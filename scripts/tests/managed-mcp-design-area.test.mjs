// DG-335 design facade (server/managed/mcp/design-area-tools.mjs): the Design
// area, design drafts, the impact report and a theme's artwork pieces over the
// same services as the Design routes, as the API key's person. The services
// authorize; these tests pin which service each verb calls, with which input,
// what is refused before anything is stored, and the routes' own mappers.
// scripts/integration/managed-mcp-design-area.test.mjs checks each verb
// against its HTTP route on a real database.

import { DOCUMENTED_MCP_VERSION } from "./helpers/contract-versions.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { assetKind } from "../../server/managed/asset-kinds.mjs";
import { MAX_BUNDLE_FILES } from "../../server/managed/design-bundle.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  facadeProblems,
  TOOL_ERROR_CODES,
} from "../../server/managed/mcp/facades.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { GUIDE_TOPICS } from "../../server/managed/mcp/guide.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { extractorRefusal } from "../../server/managed/design-import.mjs";
import { toolFailure } from "../../server/managed/mcp/errors.mjs";
import {
  copyError,
  designImportError,
} from "../../server/managed/routes/copies.mjs";
import {
  approvalError,
  domainError,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import { templateError } from "../../server/managed/routes/story-contracts.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

// The facade module (and the upload route's newly exported mapper) load inside
// each test body, so on a tree without them each test fails by itself instead
// of the whole file failing to load.
const facadeModule = () =>
  import("../../server/managed/mcp/design-area-tools.mjs");
const artworkRoutes = () =>
  import("../../server/managed/routes/theme-artwork.mjs");

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const PERSON = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const DRAFT = "11111111-1111-4111-8111-111111111111";
const PUBLISHED = "22222222-2222-4222-8222-222222222222";
const STORY_DESIGN = "33333333-3333-4333-8333-333333333333";
const HEAD = "66666666-6666-4666-8666-666666666666";
const PUBLICATION = "77777777-7777-4777-8777-777777777777";
const PROPOSAL = "88888888-8888-4888-8888-888888888888";
const NEW_REVISION = "99999999-9999-4999-8999-999999999999";
// DG-546: a new theme and a new document design as the draft verb makes them (shared, in
// the person's Personal area, never published), a published theme the person owns, and a
// document of another kind.
const NEW_THEME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NEW_DOCUMENT_DESIGN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNED_PUBLISHED = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DIAGRAM = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
// DG-551: a link and the hash of a picture sent over it.
const UPLOAD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const LINK = "https://atlas.example.test/api/v1/design-transfers/token";
const HASH = "a".repeat(64);
const ETAG = '"d-1"';
const WAVE = `sha256:${"b".repeat(64)}`;
const STORED = `sha256:${"c".repeat(64)}`;
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ACTOR = Object.freeze({
  id: PERSON,
  credential: "api-key",
  sessionId: "key-1",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 60_000,
});
const DRAFT_TEXT = `theme: harbour
label: Harbour
artwork:
  wave:
    image: ${WAVE}
    format: svg
    label: Wave
  old-mark: null
`;
const PUBLISHED_TEXT = `theme: harbour
label: Harbour
artwork:
  lighthouse:
    image: ${WAVE}
    format: svg
`;

const DOCUMENTS = {
  [DRAFT]: {
    id: DRAFT,
    kind: "theme",
    visibility: "private",
    ownerId: PERSON,
    headRevisionId: HEAD,
    publicationId: null,
  },
  [PUBLISHED]: {
    id: PUBLISHED,
    kind: "theme",
    visibility: "public",
    ownerId: OTHER,
    headRevisionId: HEAD,
    publicationId: PUBLICATION,
  },
  [STORY_DESIGN]: {
    id: STORY_DESIGN,
    kind: "story-template",
    visibility: "private",
    ownerId: PERSON,
    headRevisionId: HEAD,
    publicationId: null,
  },
  [NEW_THEME]: {
    id: NEW_THEME,
    kind: "theme",
    visibility: "shared",
    ownerId: PERSON,
    headRevisionId: HEAD,
    publicationId: null,
  },
  [NEW_DOCUMENT_DESIGN]: {
    id: NEW_DOCUMENT_DESIGN,
    kind: "document-design",
    visibility: "shared",
    ownerId: PERSON,
    headRevisionId: HEAD,
    publicationId: null,
  },
  [OWNED_PUBLISHED]: {
    id: OWNED_PUBLISHED,
    kind: "theme",
    visibility: "shared",
    ownerId: PERSON,
    headRevisionId: HEAD,
    publicationId: PUBLICATION,
  },
  [DIAGRAM]: {
    id: DIAGRAM,
    kind: "diagram",
    visibility: "private",
    ownerId: PERSON,
    headRevisionId: HEAD,
    publicationId: null,
  },
};

/** Every adapter the facade calls, recording its calls in order. */
function adapters({ answers = {}, text = DRAFT_TEXT } = {}) {
  const calls = [];
  const record = (name, answer) => async (input) => {
    calls.push([name, input]);
    const value = name in answers ? answers[name] : answer(input);
    if (value instanceof Error) throw value;
    return value;
  };
  return {
    calls,
    personal: {
      tenantId: "tenant",
      pagination: {
        begin(input) {
          calls.push(["begin", input]);
          return { position: null, limit: input.limit ?? 50 };
        },
        page({ filters, result }) {
          calls.push(["page", filters]);
          return { items: result.items, nextCursor: null };
        },
      },
      designArea: record("designArea", () => ({
        root: { value: { id: "root", slot: "design-root" }, etag: ETAG },
        viewer: { administrator: false, sections: [] },
        defaults: { theme: "corporate" },
        items: [{ id: "themes", slot: "design-themes" }],
      })),
      // DG-603: the design system reads behind read part overview.
      designSystems: record("designSystems", () => ({
        systems: [{ id: "base", name: "base", label: "Base" }],
      })),
      designSystem: record("designSystem", ({ system }) => ({
        id: system,
        name: "harbour",
        label: "Harbour",
        version: "1.2.0",
        colours: { families: [], pairs: {}, base: null },
        type: { families: [], surfaces: ["slides"], scale: [] },
        artwork: { total: 0, kinds: [] },
        logos: {
          light: null,
          dark: null,
          others: [],
          clearSpace: { ratio: 0.5, of: "height", text: "Half its height" },
          sizes: [],
          minWidth: 80,
        },
        // DG-606: the Slides, Documents and Diagrams parts.
        slides: { layoutCount: 0, designs: [] },
        documents: { designs: [], total: 0 },
        diagrams: {
          lens: "technical",
          authored: false,
          nodes: [],
          flows: [],
          zones: { fill: null, radius: 8, accentHeight: 2, accents: [] },
          infrastructure: { fill: null, text: null },
          counts: { nodes: 0, flows: 0, zones: 0, infrastructure: 0 },
        },
        health: [],
        // DG-607: the Usage part.
        usage: { total: 0, byVersion: [], byKind: [] },
      })),
      // DG-628: the export read behind read part brand-pack.
      designSystemExport: record("designSystemExport", () => ({
        name: "Harbour",
        version: "1.2.0",
        files: [
          { path: "DESIGN.md", bytes: 10, mediaType: "text/markdown" },
          { path: "brand-pack.json", bytes: 5, mediaType: "application/json" },
        ],
        notCarried: [
          { kind: "logo", name: "light", reason: "No logo for light grounds." },
        ],
        archive: Buffer.alloc(321),
      })),
    },
    copies: {
      createDesignDraft: record("createDesignDraft", () => ({
        value: { documentId: DRAFT, kind: "theme" },
        etag: ETAG,
      })),
      // DG-609: a design system started from a file, with its import report.
      importDesignSystem: record("importDesignSystem", () => ({
        value: {
          system: { documentId: DRAFT, kind: "design-package" },
          report: {
            brought: { colours: 2, layouts: 3 },
            notImported: [],
            notImportedOmitted: 0,
            problems: [],
            checks: 0,
          },
        },
        etag: ETAG,
      })),
    },
    design: {
      impact: record("impact", ({ proposalId }) => ({
        proposalId,
        kind: "theme",
        name: "harbour",
      })),
      // DG-547: null is a draft in no theme package.
      packageBump: record("packageBump", () => null),
      uploadArtwork: record("uploadArtwork", () => ({
        image: STORED,
        format: "png",
        mediaType: "image/png",
        byteLength: 68,
        created: true,
      })),
      // DG-551: a theme package as one bundle, its files over a link.
      uploadLink: record("uploadLink", ({ files = [] }) => ({
        uploadId: UPLOAD,
        url: LINK,
        expiresAt: "2026-12-17T10:05:00.000Z",
        missing: files,
      })),
      uploadedBundle: record("uploadedBundle", () => "the bundle's text"),
      // DG-552: a draft's preview, a proposal's, and the sample set.
      // DG-608 (C7): a draft's impact counts.
      draftImpact: record("draftImpact", ({ documentId }) => ({
        documentId,
        published: true,
        valid: true,
        follows: 2,
        stays: 0,
        pinned: 1,
        complete: true,
      })),
      draftPreview: record("draftPreview", ({ documentId }) => ({
        documentId,
        package: null,
        advice: { state: "ready" },
        themes: { harbour: { colors: {} } },
        designs: [
          {
            kind: "theme",
            name: "harbour",
            documentId,
            manifest: { name: "harbour" },
            contract: { slots: [] },
            theme: { colors: {} },
            samples: [{ documentId: DIAGRAM, kind: "diagram" }],
          },
        ],
        omitted: 0,
        chosenSamples: [{ documentId: DIAGRAM, readable: true }],
        maySetSamples: true,
      })),
      proposalPreview: record("proposalPreview", ({ proposalId }) => ({
        proposalId,
        package: null,
        themes: {},
        designs: [
          {
            kind: "theme",
            name: "harbour",
            documentId: PUBLISHED,
            manifest: {},
            samples: [{ documentId: DIAGRAM, kind: "diagram" }],
          },
        ],
        omitted: 0,
        chosenSamples: [],
      })),
      setSamples: record("setSamples", ({ documentId, documentIds }) => ({
        documentId,
        chosenSamples: documentIds.map((id) => ({
          documentId: id,
          readable: true,
        })),
      })),
      importBundle: record("importBundle", () => ({
        package: {
          documentId: DRAFT,
          name: "harbour",
          version: "1.1.0",
          publishedDocumentId: null,
        },
        created: true,
        changed: true,
        designs: [],
        leftOut: [],
        pictures: 49,
      })),
      exportBundle: record("exportBundle", () => ({
        name: "harbour",
        version: "1.0.0",
        designs: [],
        pictures: [{ hash: HASH }, { hash: "b".repeat(64) }],
        notCarried: [],
        url: LINK,
        expiresAt: "2026-12-17T10:05:00.000Z",
      })),
    },
    reads: {
      getDocument: record("getDocument", ({ documentId }) => {
        const document = DOCUMENTS[documentId];
        if (!document) return new StoreError("not-found");
        return { value: document, etag: ETAG };
      }),
      getRevision: record("getRevision", () => ({ id: HEAD, yaml: text })),
    },
    writes: {
      saveRevision: record("saveRevision", ({ input }) => ({
        value: {
          id: NEW_REVISION,
          documentId: DRAFT,
          yaml: input.yaml,
          diagnostics: [],
        },
        etag: '"d-2"',
      })),
      // DG-611: a folder's design-system setting (folder-design-system-services.mjs).
      getFolderDesignSystem: record("getFolderDesignSystem", ({ folderId }) =>
        folderSetting(folderId, null),
      ),
      setFolderDesignSystem: record(
        "setFolderDesignSystem",
        ({ folderId, input }) => folderSetting(folderId, input.packageId),
      ),
      clearFolderDesignSystem: record(
        "clearFolderDesignSystem",
        ({ folderId }) => folderSetting(folderId, null),
      ),
    },
    proposals: {
      getPublishedDocument: record("getPublishedDocument", () => ({
        value: { snapshot: { root: { yaml: PUBLISHED_TEXT } } },
      })),
      // DG-611: a folder design system published in place (routes/proposals.mjs adapter).
      publishFolderSystem: record("publishFolderSystem", ({ systemId }) => ({
        value: { id: PUBLICATION, documentId: systemId },
        etag: '"p-1"',
      })),
    },
  };
}

/** DG-611: a FolderDesignSystem answer with `packageId` as the folder's own setting. */
function folderSetting(folderId, packageId) {
  return {
    folderId,
    own: packageId
      ? { packageId, setBy: PERSON, setAt: "2026-12-19T10:00:00.000Z" }
      : null,
    nearest: packageId ? { packageId, folderId, inherited: false } : null,
  };
}

async function facadeOf(options) {
  const { designFacade } = await facadeModule();
  const fakes = adapters(options);
  return { tool: designFacade({ ...fakes, maxBodyBytes: 1 }), ...fakes };
}
const run = (tool, args) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state: {} });
const names = (calls) => calls.map(([name]) => name);

test("design follows the facade convention in group documents", async () => {
  const { tool } = await facadeOf();
  assert.deepEqual(facadeProblems(tool), []);
  assert.equal(tool.name, "design");
  assert.equal(tool.group, "documents");
  assert.equal(groupOf("design"), "documents");
  assert.deepEqual(Object.keys(tool.facade.verbs), [
    "area",
    "draft",
    "import",
    "read",
    "write",
    "impact",
    "preview",
    "samples",
    "artwork-list",
    "artwork-add",
    "artwork-replace",
    "artwork-retire",
    "font-list",
    "font-add",
    "font-retire",
    "upload-links",
    "bundle-import",
    "bundle-export",
    "publish",
    "folder-get",
    "folder-set",
    "folder-clear",
    // DG-610: reads the brand settings; the change stays in Atlas.
    "brand-settings",
  ]);
  for (const spec of Object.values(tool.facade.verbs))
    for (const code of spec.errors)
      assert.ok(TOOL_ERROR_CODES.includes(code), code);
  for (const verb of ["read", "impact", "artwork-list", "brand-settings"])
    assert.equal(tool.writeFor({ verb }), false, verb);
  // DG-343: area creates a missing Design area for an administrator.
  for (const verb of [
    "area",
    "draft",
    "import",
    "write",
    "artwork-add",
    "artwork-replace",
    "artwork-retire",
    "upload-links",
    "bundle-import",
    "bundle-export",
  ])
    assert.equal(tool.writeFor({ verb }), true, verb);
  assert.equal(tool.costFor({ verb: "area" }), 2);
  assert.equal(tool.costFor({ verb: "draft" }), 3);
  assert.equal(tool.costFor({ verb: "import" }), 4);
  assert.equal(tool.costFor({ verb: "artwork-add" }), 4);
  assert.equal(tool.costFor({ verb: "artwork-retire" }), 2);
  assert.equal(tool.costFor({ verb: "read" }), 2);
  assert.equal(tool.costFor({ verb: "write" }), 4);
  assert.equal(tool.costFor({ verb: "upload-links" }), 2);
  // DG-549: a theme's own font files.
  assert.equal(tool.writeFor({ verb: "font-list" }), false);
  for (const verb of ["font-add", "font-retire"])
    assert.equal(tool.writeFor({ verb }), true, verb);
  assert.equal(tool.costFor({ verb: "font-list" }), 2);
  assert.equal(tool.costFor({ verb: "font-add" }), 4);
  assert.equal(tool.costFor({ verb: "font-retire" }), 2);
  assert.equal(tool.costFor({ verb: "bundle-import" }), 5);
  assert.equal(tool.costFor({ verb: "bundle-export" }), 3);
});

test("artwork data has the upload route's 512 KiB cap and picture types", async () => {
  const { ARTWORK_DATA_MAX_CHARS, ARTWORK_MAX_BYTES, designAreaTools } =
    await facadeModule();
  const { THEME_ARTWORK_BODY_BYTES } = await artworkRoutes();
  assert.equal(ARTWORK_MAX_BYTES, 512 * 1024);
  // Exactly the base64 length of a 512 KiB picture.
  assert.equal(
    ARTWORK_DATA_MAX_CHARS,
    Buffer.alloc(ARTWORK_MAX_BYTES).toString("base64").length,
  );
  const { tool } = await facadeOf();
  const { validate } = compileInput(tool.inputSchema);
  const add = {
    verb: "artwork-add",
    documentId: DRAFT,
    expectedRevision: HEAD,
    name: "Harbour",
    data: PNG_BASE64,
    mediaType: "image/png",
  };
  assert.equal(validate(add), true);
  assert.equal(validate({ ...add, mediaType: "image/gif" }), false);
  assert.equal(validate({ ...add, data: "data:image/png;base64,AAAA" }), false);
  assert.equal(
    validate({ ...add, data: "A".repeat(ARTWORK_DATA_MAX_CHARS + 4) }),
    false,
  );
  for (const key of ["expectedRevision", "name", "data", "mediaType"]) {
    const missing = { ...add };
    delete missing[key];
    assert.equal(validate(missing), false, key);
  }
  assert.equal(validate({ verb: "area", documentId: DRAFT }), false);
  // DG-608: impact takes documentId or proposalId; the run refuses neither and both.
  assert.equal(validate({ verb: "impact", documentId: DRAFT }), true);
  // The tool body is the route's, inside the tool-call envelope.
  const envelopes = [];
  const [offered] = designAreaTools({
    envelope: (bytes) => {
      envelopes.push(bytes);
      return bytes + 1;
    },
    ...adapters(),
  });
  assert.deepEqual(envelopes, [THEME_ARTWORK_BODY_BYTES]);
  assert.equal(offered.maxBodyBytes, THEME_ARTWORK_BODY_BYTES + 1);
});

test("area reads the Design area as the person, paged as the route pages it", async () => {
  const { tool, calls } = await facadeOf();
  const value = await run(tool, { verb: "area", limit: 10 });
  assert.deepEqual(names(calls), ["begin", "designArea", "page"]);
  assert.equal(calls[0][1].purpose, "design-area.children");
  assert.deepEqual(calls[1][1], { actor: ACTOR, position: null, limit: 10 });
  assert.deepEqual(value.root, { id: "root", slot: "design-root" });
  assert.equal(value.etag, ETAG);
  assert.deepEqual(value.children, {
    items: [{ id: "themes", slot: "design-themes" }],
    nextCursor: null,
  });
  assert.deepEqual(value.viewer, { administrator: false, sections: [] });
  assert.deepEqual(value.defaults, { theme: "corporate" });
});

test("draft and impact call the routes' services with their inputs", async () => {
  const { tool, calls } = await facadeOf();
  await run(tool, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    title: "Harbour (draft)",
  });
  await run(tool, {
    verb: "draft",
    newTheme: { name: "harbour", label: "Harbour" },
  });
  await run(tool, {
    verb: "draft",
    newDocumentDesign: { name: "basic-a4", label: "Basic A4", family: "basic" },
  });
  const impact = await run(tool, { verb: "impact", proposalId: PROPOSAL });
  assert.deepEqual(names(calls), [
    "createDesignDraft",
    "createDesignDraft",
    "createDesignDraft",
    "impact",
  ]);
  assert.deepEqual(calls[0][1], {
    actor: ACTOR,
    input: { sourcePublicationId: PUBLICATION, title: "Harbour (draft)" },
    requestId: "req-1",
  });
  assert.deepEqual(calls[1][1].input, {
    newTheme: { name: "harbour", label: "Harbour" },
  });
  assert.deepEqual(calls[2][1].input, {
    newDocumentDesign: { name: "basic-a4", label: "Basic A4", family: "basic" },
  });
  assert.deepEqual(calls[3][1], { actor: ACTOR, proposalId: PROPOSAL });
  assert.equal(impact.kind, "theme");
  // Without the design draft service the verb is the route's 503.
  const { designFacade } = await facadeModule();
  const bare = designFacade({
    ...adapters(),
    copies: {},
    maxBodyBytes: 1,
  });
  const refusal = await run(bare, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
  }).catch((error) => bare.mapErrorFor({ verb: "draft" })(error));
  assert.deepEqual(
    [refusal.status, refusal.code],
    [503, "service-unavailable"],
  );
});

test("artwork-list reads a published theme's publication and an own draft's head", async () => {
  const published = await facadeOf();
  const listed = await run(published.tool, {
    verb: "artwork-list",
    documentId: PUBLISHED,
  });
  assert.deepEqual(names(published.calls), [
    "getDocument",
    "getPublishedDocument",
  ]);
  assert.equal(listed.draft, false);
  assert.equal(listed.publicationId, PUBLICATION);
  assert.deepEqual(listed.pieces, [
    {
      slug: "lighthouse",
      label: "Lighthouse",
      retired: false,
      image: WAVE,
      format: "svg",
      // DG-551: a piece that names no kind is an element.
      kind: "element",
    },
  ]);
  const own = await facadeOf();
  const drafted = await run(own.tool, {
    verb: "artwork-list",
    documentId: DRAFT,
  });
  assert.deepEqual(names(own.calls), ["getDocument", "getRevision"]);
  assert.deepEqual(own.calls[1][1], {
    actor: ACTOR,
    documentId: DRAFT,
    revisionId: HEAD,
  });
  assert.equal(drafted.draft, true);
  assert.equal(drafted.revisionId, HEAD);
  assert.deepEqual(
    drafted.pieces.map(({ slug, retired }) => [slug, retired]),
    [
      ["wave", false],
      ["old-mark", true],
    ],
  );
  // Another kind is not-found, as an unknown document.
  const story = await facadeOf();
  await assert.rejects(
    run(story.tool, { verb: "artwork-list", documentId: STORY_DESIGN }),
    { name: "StoreError", code: "not-found" },
  );
  assert.deepEqual(names(story.calls), ["getDocument"]);
});

test("artwork-add uploads as the route does, then saves one splice into the own draft", async () => {
  const { tool, calls } = await facadeOf();
  const added = await run(tool, {
    verb: "artwork-add",
    documentId: DRAFT,
    expectedRevision: HEAD,
    name: "Harbour mark",
    data: PNG_BASE64,
    mediaType: "image/png",
  });
  assert.deepEqual(names(calls), [
    "getDocument",
    "getRevision",
    "uploadArtwork",
    "saveRevision",
  ]);
  assert.deepEqual(calls[2][1], {
    actor: ACTOR,
    documentId: DRAFT,
    body: { data: `data:image/png;base64,${PNG_BASE64}` },
    requestId: "req-1",
  });
  const save = calls[3][1];
  assert.equal(save.actor, ACTOR);
  assert.equal(save.documentId, DRAFT);
  assert.equal(save.ifMatch, ETAG);
  assert.equal(save.input.expectedRevisionId, HEAD);
  // The theme kind's own schema version, as theme_write saves it.
  assert.equal(save.input.schemaVersion, assetKind("theme").schemaVersion);
  const saved = parse(save.input.yaml);
  assert.equal(saved.artwork["harbour-mark"].image, STORED);
  assert.equal(saved.artwork["harbour-mark"].format, "png");
  assert.equal(saved.artwork["harbour-mark"].label, "Harbour mark");
  // The rest of the text is untouched.
  assert.ok(save.input.yaml.startsWith(DRAFT_TEXT.trimEnd().split("\n")[0]));
  assert.equal(saved.artwork.wave.image, WAVE);
  assert.equal(saved.artwork["old-mark"], null);
  assert.equal(added.slug, "harbour-mark");
  assert.equal(added.image, STORED);
  assert.equal(added.changed, true);
  assert.equal(added.revision.id, NEW_REVISION);
  assert.equal("yaml" in added.revision, false);
  assert.equal(added.etag, '"d-2"');
});

test("DG-551: a JPEG background is added with its kind, and a replace may change the kind", async () => {
  const picture = { data: PNG_BASE64, mediaType: "image/jpeg" };
  const add = await facadeOf();
  await run(add.tool, {
    verb: "artwork-add",
    documentId: DRAFT,
    expectedRevision: HEAD,
    name: "Skyline",
    kind: "background",
    ...picture,
  });
  assert.deepEqual(add.calls[2][1].body, {
    data: `data:image/jpeg;base64,${PNG_BASE64}`,
  });
  assert.equal(
    parse(add.calls[3][1].input.yaml).artwork.skyline.kind,
    "background",
  );
  const replace = await facadeOf();
  await run(replace.tool, {
    verb: "artwork-replace",
    documentId: DRAFT,
    expectedRevision: HEAD,
    slug: "wave",
    kind: "photo",
    ...picture,
  });
  const wave = parse(replace.calls.at(-1)[1].input.yaml).artwork.wave;
  assert.equal(wave.kind, "photo");
  assert.equal(wave.image, STORED);
  // The argument check refuses an unknown kind before the verb runs.
  const { validate } = compileInput(add.tool.inputSchema);
  const args = (kind) => ({
    verb: "artwork-add",
    documentId: DRAFT,
    expectedRevision: HEAD,
    name: "Skyline",
    kind,
    ...picture,
  });
  assert.equal(validate(args("photo")), true);
  assert.equal(validate(args("wallpaper")), false);
});

test("an artwork change outside the own current draft stores nothing", async () => {
  const picture = { data: PNG_BASE64, mediaType: "image/png" };
  const cases = [
    [
      "a published theme",
      { verb: "artwork-add", documentId: PUBLISHED, name: "Mark", ...picture },
      { name: "ToolArgumentError" },
      ["getDocument"],
    ],
    [
      "another kind",
      { verb: "artwork-retire", documentId: STORY_DESIGN, slug: "wave" },
      { name: "StoreError", code: "not-found" },
      ["getDocument"],
    ],
    [
      "a stale expectedRevision",
      {
        verb: "artwork-add",
        documentId: DRAFT,
        name: "Mark",
        ...picture,
        expectedRevision: NEW_REVISION,
      },
      { name: "StoreError", code: "conflict" },
      ["getDocument"],
    ],
    [
      "a taken slug",
      { verb: "artwork-add", documentId: DRAFT, name: "Wave", ...picture },
      { name: "ToolArgumentError" },
      ["getDocument", "getRevision"],
    ],
    [
      "a retired slug added again",
      { verb: "artwork-add", documentId: DRAFT, name: "Old mark", ...picture },
      { name: "ToolArgumentError" },
      ["getDocument", "getRevision"],
    ],
    [
      "a replace of no piece",
      {
        verb: "artwork-replace",
        documentId: DRAFT,
        slug: "absent",
        ...picture,
      },
      { name: "ToolArgumentError" },
      ["getDocument", "getRevision"],
    ],
    [
      "a replace of a retired piece",
      {
        verb: "artwork-replace",
        documentId: DRAFT,
        slug: "old-mark",
        ...picture,
      },
      { name: "ToolArgumentError" },
      ["getDocument", "getRevision"],
    ],
  ];
  for (const [label, args, refusal, reached] of cases) {
    const { tool, calls } = await facadeOf();
    await assert.rejects(
      run(tool, { expectedRevision: HEAD, ...args }),
      refusal,
      label,
    );
    assert.deepEqual(names(calls), reached, label);
  }
  // Artwork written in a way only Source changes: refused before the upload.
  const sourceOnly = await facadeOf({
    text: "theme: harbour\nlabel: Harbour\nartwork: [wave]\n",
  });
  await assert.rejects(
    run(sourceOnly.tool, {
      verb: "artwork-add",
      documentId: DRAFT,
      expectedRevision: HEAD,
      name: "Mark",
      ...picture,
    }),
    { name: "ToolArgumentError" },
  );
  assert.deepEqual(names(sourceOnly.calls), ["getDocument", "getRevision"]);
});

test("a refused picture is the upload route's refusal and nothing is saved", async () => {
  const { uploadError } = await artworkRoutes();
  const unsafe = new StoreError("invalid-upload");
  unsafe.upload = {
    status: 422,
    code: "validation-failed",
    message: "The SVG has a script.",
  };
  const { tool, calls } = await facadeOf({
    answers: { uploadArtwork: unsafe },
  });
  const args = {
    verb: "artwork-replace",
    documentId: DRAFT,
    expectedRevision: HEAD,
    slug: "wave",
    data: PNG_BASE64,
    mediaType: "image/svg+xml",
  };
  const error = await run(tool, args).then(
    () => assert.fail("the refusal was not raised"),
    (raised) => raised,
  );
  assert.deepEqual(names(calls), [
    "getDocument",
    "getRevision",
    "uploadArtwork",
  ]);
  assert.equal(
    calls[2][1].body.data.startsWith("data:image/svg+xml;base64,"),
    true,
  );
  const mapped = tool.mapErrorFor({ verb: "artwork-replace" })(error);
  const route = uploadError(unsafe);
  assert.deepEqual(
    [mapped.status, mapped.code, mapped.message],
    [route.status, route.code, route.message],
  );
  assert.deepEqual([mapped.status, mapped.code], [422, "validation-failed"]);
});

test("artwork-replace and artwork-retire splice only the named piece", async () => {
  const replaced = await facadeOf();
  const result = await run(replaced.tool, {
    verb: "artwork-replace",
    documentId: DRAFT,
    expectedRevision: HEAD,
    slug: "wave",
    data: PNG_BASE64,
    mediaType: "image/png",
  });
  const afterReplace = parse(replaced.calls.at(-1)[1].input.yaml);
  assert.deepEqual(afterReplace.artwork.wave, {
    image: STORED,
    format: "png",
    label: "Wave",
  });
  assert.equal(result.changed, true);
  const retired = await facadeOf();
  await run(retired.tool, {
    verb: "artwork-retire",
    documentId: DRAFT,
    expectedRevision: HEAD,
    slug: "wave",
  });
  assert.deepEqual(names(retired.calls), [
    "getDocument",
    "getRevision",
    "saveRevision",
  ]);
  const afterRetire = parse(retired.calls.at(-1)[1].input.yaml);
  assert.equal(afterRetire.artwork.wave, null);
  assert.equal(afterRetire.artwork["old-mark"], null);
  // A piece already retired changes nothing and saves nothing.
  const again = await facadeOf();
  const unchanged = await run(again.tool, {
    verb: "artwork-retire",
    documentId: DRAFT,
    expectedRevision: HEAD,
    slug: "old-mark",
  });
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.revision, null);
  assert.deepEqual(names(again.calls), ["getDocument", "getRevision"]);
});

test("DG-551 a theme package travels over links, never through the model", async () => {
  const { tool, calls } = await facadeOf();
  const { validate } = compileInput(tool.inputSchema);
  assert.equal(validate({ verb: "upload-links" }), true);
  assert.equal(validate({ verb: "upload-links", files: [HASH] }), true);
  for (const files of [
    ["A".repeat(64)],
    ["abc"],
    Array(MAX_BUNDLE_FILES + 1).fill(HASH),
  ])
    assert.equal(validate({ verb: "upload-links", files }), false);
  assert.equal(validate({ verb: "bundle-export" }), false);

  const link = await run(tool, { verb: "upload-links", files: [HASH] });
  assert.deepEqual([link.url, link.missing], [LINK, [HASH]]);
  await run(tool, { verb: "upload-links" });
  const sent = await run(tool, { verb: "bundle-import", uploadId: UPLOAD });
  assert.equal(sent.package.documentId, DRAFT);
  const bundle = { format: "atlas-design-bundle", version: 1 };
  await run(tool, { verb: "bundle-import", bundle });
  const given = await run(tool, { verb: "bundle-export", documentId: DRAFT });
  assert.equal(given.pictureCount, 2);
  assert.equal("pictures" in given, false, "the hashes are in the bundle");
  assert.deepEqual(calls, [
    ["uploadLink", { actor: ACTOR, files: [HASH] }],
    ["uploadLink", { actor: ACTOR }],
    ["uploadedBundle", { actor: ACTOR, uploadId: UPLOAD }],
    [
      "importBundle",
      { actor: ACTOR, bundle: "the bundle's text", requestId: "req-1" },
    ],
    ["importBundle", { actor: ACTOR, bundle, requestId: "req-1" }],
    ["exportBundle", { actor: ACTOR, documentId: DRAFT }],
  ]);
});

test("DG-551 an import names one bundle, and no service means unavailable", async () => {
  const { tool, calls } = await facadeOf();
  for (const args of [{}, { uploadId: UPLOAD, bundle: {} }])
    await assert.rejects(run(tool, { verb: "bundle-import", ...args }), {
      name: "ToolArgumentError",
    });
  assert.deepEqual(calls, []);
  const { designFacade } = await facadeModule();
  const bare = designFacade({ ...adapters(), design: {}, maxBodyBytes: 1 });
  for (const args of [
    { verb: "upload-links" },
    { verb: "bundle-import", bundle: {} },
    { verb: "bundle-export", documentId: DRAFT },
  ])
    await assert.rejects(run(bare, args), { code: "unavailable" });
});

// DG-552: what designs look like on real work, and the documents they are tried out on.

test("DG-552: preview reads the draft's preview without what only the browser draws with", async () => {
  const { tool, calls } = await facadeOf();
  const answer = await run(tool, { verb: "preview", documentId: DRAFT });
  assert.deepEqual(calls, [
    ["draftPreview", { actor: ACTOR, documentId: DRAFT }],
  ]);
  assert.equal(answer.documentId, DRAFT);
  assert.equal("themes" in answer, false);
  for (const key of ["manifest", "contract", "theme"])
    assert.equal(key in answer.designs[0], false, key);
  assert.deepEqual(answer.designs[0].samples, [
    { documentId: DIAGRAM, kind: "diagram" },
  ]);
  assert.equal(answer.maySetSamples, true);
  // The switch is on by default (owner decision 2026-12-18): one address per design and sample.
  assert.equal(answer.pictures.length, 1);
  assert.match(answer.next, /Bearer/);
  assert.equal(tool.mapErrorFor({ verb: "preview" }), templateError);
});

test("DG-552: with the key switch off, preview lists no address a key could not open", async () => {
  const { designFacade } = await facadeModule();
  const tool = designFacade({
    ...adapters(),
    maxBodyBytes: 1,
    pictureKeys: false,
  });
  const answer = await run(tool, { verb: "preview", documentId: DRAFT });
  assert.equal(answer.pictures, null);
  assert.match(answer.next, /open in Atlas/);
});

test("DG-552: with the key switch on, preview lists each design on each sample", async () => {
  const { designFacade } = await facadeModule();
  const fakes = adapters();
  const tool = designFacade({ ...fakes, maxBodyBytes: 1, pictureKeys: true });
  const page = await run(tool, {
    verb: "preview",
    documentId: DRAFT,
    scheme: "dark",
  });
  assert.deepEqual(page.pictures, [
    {
      design: DRAFT,
      sample: DIAGRAM,
      url: `/api/v1/design-drafts/${DRAFT}/preview/page?design=${DRAFT}&sample=${DIAGRAM}&scheme=dark`,
    },
  ]);
  assert.match(page.next, /Bearer/);
  const pdf = await run(tool, {
    verb: "preview",
    documentId: DRAFT,
    format: "pdf",
  });
  assert.equal(
    pdf.pictures[0].url,
    `/api/v1/design-drafts/${DRAFT}/preview/pdf?design=${DRAFT}&sample=${DIAGRAM}&scheme=light`,
  );
  // A proposal's pictures open on its review page only, switch or not.
  const proposal = await run(tool, { verb: "preview", proposalId: PROPOSAL });
  assert.equal(proposal.pictures, null);
  assert.match(proposal.next, /review page/);
});

test("DG-552: preview of a proposal is the approver's preview; exactly one of the two ids", async () => {
  const { tool, calls } = await facadeOf();
  const answer = await run(tool, { verb: "preview", proposalId: PROPOSAL });
  assert.deepEqual(calls, [
    ["proposalPreview", { actor: ACTOR, proposalId: PROPOSAL }],
  ]);
  assert.equal(answer.proposalId, PROPOSAL);
  assert.equal("themes" in answer, false);
  assert.equal("manifest" in answer.designs[0], false);
  for (const args of [{}, { documentId: DRAFT, proposalId: PROPOSAL }])
    await assert.rejects(run(tool, { verb: "preview", ...args }), {
      name: "ToolArgumentError",
    });
  assert.equal(calls.length, 1);
  // A decided proposal is the route's conflict.
  const decided = tool.mapErrorFor({ verb: "preview" })(
    new StoreError("conflict"),
  );
  assert.deepEqual([decided.status, decided.code], [409, "conflict"]);
});

// DG-608 (C7, F7): impact with documentId counts the person's draft as its route does.
test("DG-608: impact of a draft is the route's counts; exactly one of the two ids", async () => {
  const { tool, calls } = await facadeOf();
  const answer = await run(tool, { verb: "impact", documentId: DRAFT });
  assert.deepEqual(calls, [
    ["draftImpact", { actor: ACTOR, documentId: DRAFT }],
  ]);
  assert.deepEqual(
    [answer.documentId, answer.follows, answer.pinned, answer.complete],
    [DRAFT, 2, 1, true],
  );
  for (const args of [{}, { documentId: DRAFT, proposalId: PROPOSAL }])
    await assert.rejects(run(tool, { verb: "impact", ...args }), {
      name: "ToolArgumentError",
    });
  assert.equal(calls.length, 1);
  // A draft the person may not change is the route's not-found.
  const hidden = tool.mapErrorFor({ verb: "impact" })(
    new StoreError("not-found"),
  );
  assert.deepEqual([hidden.status, hidden.code], [404, "not-found"]);
});

test("DG-552: samples sets the set as the route does; a refusal is the route's", async () => {
  const { tool, calls } = await facadeOf();
  const answer = await run(tool, {
    verb: "samples",
    documentId: DRAFT,
    documentIds: [DIAGRAM, NEW_THEME],
  });
  assert.deepEqual(calls, [
    [
      "setSamples",
      {
        actor: ACTOR,
        documentId: DRAFT,
        documentIds: [DIAGRAM, NEW_THEME],
        requestId: "req-1",
      },
    ],
  ]);
  assert.deepEqual(
    answer.chosenSamples.map((sample) => sample.documentId),
    [DIAGRAM, NEW_THEME],
  );
  // The same document twice, too many, or no list are refused by the tool's schema, before
  // the service runs.
  const { MAX_DESIGN_SAMPLES } =
    await import("../../server/managed/repositories/design-samples.mjs");
  const many = Array.from(
    { length: MAX_DESIGN_SAMPLES + 1 },
    (_, n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`,
  );
  const { validate } = compileInput(tool.inputSchema);
  const set = (documentIds) => ({
    verb: "samples",
    documentId: DRAFT,
    documentIds,
  });
  assert.equal(validate(set([DIAGRAM])), true);
  assert.equal(validate(set([])), true);
  assert.equal(validate(set(many.slice(1))), true);
  for (const documentIds of [
    [DIAGRAM, DIAGRAM],
    many,
    undefined,
    ["not-an-id"],
  ])
    assert.equal(validate(set(documentIds)), false, String(documentIds));
  assert.equal(validate({ verb: "samples", documentIds: [] }), false);
  assert.equal(
    validate({ verb: "preview", documentId: DRAFT, scheme: "sepia" }),
    false,
  );
  assert.equal(
    validate({ verb: "preview", documentId: DRAFT, format: "svg" }),
    false,
  );
  assert.equal(calls.length, 1);
  const map = tool.mapErrorFor({ verb: "samples" });
  const forbidden = map(new StoreError("forbidden"));
  assert.deepEqual([forbidden.status, forbidden.code], [403, "forbidden"]);
  const unreadable = map(new StoreError("invalid-content"));
  assert.equal(unreadable.status, 422);
});

test("DG-552: without the preview services, preview and samples are unavailable", async () => {
  const { designFacade } = await facadeModule();
  const {
    draftPreview: _d,
    proposalPreview: _p,
    setSamples: _s,
    ...rest
  } = adapters().design;
  const bare = designFacade({ ...adapters(), design: rest, maxBodyBytes: 1 });
  for (const args of [
    { verb: "preview", documentId: DRAFT },
    { verb: "preview", proposalId: PROPOSAL },
    { verb: "samples", documentId: DRAFT, documentIds: [] },
  ])
    await assert.rejects(run(bare, args), { code: "unavailable" });
});

// DG-609: a design system's package text with two open "check this" marks.
const MARKED_PACKAGE = `package: harbour
label: Harbour
version: 1.0.0
theme: harbour
checks:
  - part: colours
    key: slide.title
    from: slide 1
  - part: type
    key: body
    from: slide 2
`;

test("import calls the import service with the file as the route takes it", async () => {
  const { tool, calls } = await facadeOf();
  const imported = await run(tool, {
    verb: "import",
    newPackage: { name: "harbour", label: "Harbour" },
    designMd: "# Harbour\n",
  });
  await run(tool, {
    verb: "import",
    newPackage: { name: "harbour", label: "Harbour" },
    folderId: DRAFT,
    basedOn: "base",
    file: { format: "pptx", data: PNG_BASE64 },
  });
  assert.deepEqual(names(calls), ["importDesignSystem", "importDesignSystem"]);
  assert.deepEqual(calls[0][1], {
    actor: ACTOR,
    input: {
      format: "design-md",
      name: "harbour",
      label: "Harbour",
      text: "# Harbour\n",
    },
    requestId: "req-1",
  });
  assert.deepEqual(calls[1][1].input, {
    format: "pptx",
    name: "harbour",
    label: "Harbour",
    folderId: DRAFT,
    basedOn: "base",
    file: PNG_BASE64,
  });
  assert.deepEqual(imported.system, {
    documentId: DRAFT,
    kind: "design-package",
  });
  assert.equal(imported.report.brought.colours, 2);
  // DG-652: the count of slide layouts reaches the assistant, and the verb says they come.
  assert.equal(imported.report.brought.layouts, 3);
  assert.match(
    tool.facade.verbs.import.summary,
    /A PowerPoint also brings its slide layouts\./,
  );
  // DG-628: a design tokens JSON text goes as text with format tokens-json.
  await run(tool, {
    verb: "import",
    newPackage: { name: "harbour", label: "Harbour" },
    tokensJson: '{"color": {}}',
  });
  assert.deepEqual(calls[2][1].input, {
    format: "tokens-json",
    name: "harbour",
    label: "Harbour",
    text: '{"color": {}}',
  });
});

test("import refuses both or neither file, and basedOn alone, before the service", async () => {
  const { tool, calls } = await facadeOf();
  const newPackage = { name: "harbour", label: "Harbour" };
  for (const args of [
    { newPackage },
    {
      newPackage,
      designMd: "# Harbour\n",
      file: { format: "pdf", data: PNG_BASE64 },
    },
    { newPackage, designMd: "# Harbour\n", basedOn: "base" },
    // DG-628: tokensJson is one of the three, never beside another.
    { newPackage, designMd: "# Harbour\n", tokensJson: "{}" },
    {
      newPackage,
      tokensJson: "{}",
      file: { format: "pdf", data: PNG_BASE64 },
    },
  ])
    await assert.rejects(run(tool, { verb: "import", ...args }), {
      name: "ToolArgumentError",
    });
  assert.equal(calls.length, 0, "nothing reached the import service");
});

test("an import file past its bound is request-too-large over MCP, never internal", async () => {
  const tooLarge = extractorRefusal({ status: 413 });
  const { tool } = await facadeOf({
    answers: { importDesignSystem: tooLarge },
  });
  const error = await run(tool, {
    verb: "import",
    newPackage: { name: "harbour", label: "Harbour" },
    file: { format: "pptx", data: PNG_BASE64 },
  }).then(
    () => assert.fail("the import was refused"),
    (failure) => failure,
  );
  const failure = toolFailure(error, tool.mapErrorFor({ verb: "import" }));
  assert.equal(failure.status, 413);
  assert.equal(failure.code, "request-too-large");
  assert.ok(TOOL_ERROR_CODES.includes(failure.code), failure.code);
  assert.ok(
    tool.facade.verbs.import.errors.includes("request-too-large"),
    "the verb lists the code",
  );
});

test("read without part of a design system answers its open checks", async () => {
  const pkg = {
    id: DRAFT,
    kind: "design-package",
    visibility: "private",
    ownerId: PERSON,
    headRevisionId: HEAD,
    publicationId: null,
  };
  const { tool } = await facadeOf({
    text: MARKED_PACKAGE,
    answers: { getDocument: { value: pkg, etag: ETAG } },
  });
  const read = await run(tool, { verb: "read", documentId: DRAFT });
  assert.equal(read.kind, "design-package");
  assert.deepEqual(read.checks, [
    { part: "colours", key: "slide.title", from: "slide 1" },
    { part: "type", key: "body", from: "slide 2" },
  ]);
  // A theme's read has no checks.
  const { tool: themes } = await facadeOf();
  const theme = await run(themes, { verb: "read", documentId: DRAFT });
  assert.equal(theme.kind, "theme");
  assert.equal("checks" in theme, false);
});

test("failures map through the routes' own mappers", async () => {
  const { uploadError } = await artworkRoutes();
  const { tool } = await facadeOf();
  assert.equal(tool.mapErrorFor({ verb: "area" }), domainError);
  assert.equal(tool.mapErrorFor({ verb: "artwork-list" }), domainError);
  assert.equal(tool.mapErrorFor({ verb: "draft" }), copyError);
  // DG-609: the import route's mapper, which answers a file's own refusal.
  assert.equal(tool.mapErrorFor({ verb: "import" }), designImportError);
  assert.equal(tool.mapErrorFor({ verb: "impact" }), templateError);
  assert.equal(tool.mapErrorFor({ verb: "artwork-add" }), uploadError);
  assert.equal(tool.mapErrorFor({ verb: "artwork-replace" }), uploadError);
  assert.equal(tool.mapErrorFor({ verb: "artwork-retire" }), writeError);
  // DG-611: the publish route's and the folder routes' mappers.
  assert.equal(tool.mapErrorFor({ verb: "publish" }), approvalError);
  assert.equal(tool.mapErrorFor({ verb: "folder-get" }), domainError);
  assert.equal(tool.mapErrorFor({ verb: "folder-set" }), writeError);
  assert.equal(tool.mapErrorFor({ verb: "folder-clear" }), writeError);
  for (const verb of Object.keys(tool.facade.verbs)) {
    const missing = tool.mapErrorFor({ verb })(new StoreError("not-found"));
    assert.deepEqual([missing.status, missing.code], [404, "not-found"], verb);
  }
  for (const verb of ["artwork-add", "artwork-replace", "artwork-retire"]) {
    const stale = tool.mapErrorFor({ verb })(new StoreError("conflict"));
    assert.deepEqual([stale.status, stale.code], [409, "conflict"], verb);
  }
});

test("composition offers the facade with the design services; mcpAdapter fails closed", async () => {
  const { designAreaTools } = await facadeModule();
  const envelope = (bytes) => bytes;
  const fakes = adapters();
  assert.deepEqual(
    designAreaTools({ envelope, ...fakes, design: undefined }),
    [],
  );
  assert.deepEqual(
    designAreaTools({ envelope, ...fakes }).map((tool) => tool.name),
    ["design"],
  );
  const stub = new Proxy(
    {},
    { get: (target, key) => (key === "then" ? undefined : () => ({})) },
  );
  const offered = (extra) =>
    createManagedTools({
      reads: stub,
      writes: stub,
      personal: stub,
      proposals: stub,
      copies: stub,
      ...extra,
    }).some((tool) => tool.name === "design");
  assert.equal(offered({}), false);
  assert.equal(offered({ design: fakes.design }), true);
  const base = {
    reads: stub,
    writes: stub,
    authenticateBearer: async () => ({}),
  };
  for (const name of ["impact", "packageBump", "uploadArtwork"]) {
    const partial = { ...adapters().design };
    delete partial[name];
    assert.throws(
      () => mcpAdapter({ ...base, design: partial }),
      /Invalid managed MCP/,
      name,
    );
  }
  // The composed server hands the MCP adapter the Design routes' services.
  const store = {
    ready: async () => true,
    read: async () => {
      throw new Error("not used");
    },
    transaction: async () => {
      throw new Error("not used");
    },
    close: async () => {},
  };
  const uploads = [];
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      mcpEnabled: true,
    },
    seams: {
      store,
      createThemeArtworkServices: () => ({
        authorizeUpload: async () => {},
        upload: async (input) => {
          uploads.push(input);
          return { image: STORED, format: "png" };
        },
        read: async () => null,
      }),
    },
  });
  assert.ok(composed.dependencies.mcp.protocol.toolNames().includes("design"));
  assert.equal(typeof composed.dependencies.themeArtwork.upload, "function");
  // Built once in the dependencies, so a suite that composes its own MCP
  // adapter from them (the DB suites) gets the same facade services.
  assert.equal(typeof composed.dependencies.design, "object");
  assert.ok(Object.isFrozen(composed.dependencies.design));
  assert.deepEqual(Object.keys(composed.dependencies.design).sort(), [
    // DG-610: the brand-settings verb reads the brand settings service.
    "brandSettings",
    "draftImpact",
    "draftPreview",
    "exportBundle",
    "impact",
    "importBundle",
    "knownFonts",
    "packageBump",
    "proposalPreview",
    "setSamples",
    "uploadArtwork",
    "uploadFont",
    "uploadLink",
    "uploadedBundle",
  ]);
  assert.equal(uploads.length, 0);
});

test("the contract lists the facade with its operations, actions and version", () => {
  const mcp = contract["x-managed-mcp"];
  const byId = new Map();
  for (const methods of Object.values(contract.paths))
    for (const operation of Object.values(methods))
      if (operation?.operationId) byId.set(operation.operationId, operation);
  const entry = mcp.tools.find((tool) => tool.name === "design");
  assert.equal(entry.group, "documents");
  assert.deepEqual(entry.operations, [
    "getDesignArea",
    "createDesignDraft",
    "getDesignImpact",
    "getDocument",
    "getRevision",
    "getPublishedDocument",
    "uploadThemeArtwork",
    "saveRevision",
    "getDesignDraftPackage",
    "putDesignTransferFile",
    "getDesignTransferFile",
    "getDesignPreview",
    "getDesignDraftPreview",
    "setDesignSamples",
    "uploadThemeFont",
    // DG-603: read part overview.
    "getDesignSystems",
    "getDesignSystem",
    // DG-607: read part design-md is the export's text.
    "getDesignSystemExport",
    // DG-611: publish and folder-get, folder-set, folder-clear.
    "publishFolderDesignSystem",
    "getFolderDesignSystem",
    "setFolderDesignSystem",
    "clearFolderDesignSystem",
    // DG-608: impact with documentId.
    "getDesignDraftImpact",
    // DG-609: verb import.
    "importDesignSystem",
    // DG-610: verb brand-settings.
    "getBrandSettings",
  ]);
  assert.deepEqual(entry.actions, [
    "mcp.connect",
    ...new Set(
      entry.operations.map((id) => byId.get(id)["x-authorization-action"]),
    ),
  ]);
  assert.ok(mcp.facades.offered.includes("design"));
  for (const family of ["design-area", "theme-artwork", "folder-design-system"])
    assert.ok(!mcp.exclusions.planned.some((e) => e.family === family), family);
  const raw = mcp.exclusions.excluded.find((e) => e.family === "raw-bytes");
  assert.ok(raw.operations.includes("getThemeArtwork"));
  // The documented tool contract, not a pin (DG-597).
  assert.equal(mcp.serverInfo.version, DOCUMENTED_MCP_VERSION);
  assert.ok(GUIDE_TOPICS.includes("design"));
  // The DG-420 design tools stay as they are.
  for (const name of [
    "theme_read",
    "theme_write",
    "story_template_read",
    "story_template_write",
  ])
    assert.ok(
      mcp.tools.some((tool) => tool.name === name),
      name,
    );
});

// DG-546: the own-draft rule, the kind-generic write with dryRun, and read.

test("isOwnDraft: a private draft or a never-published document of the person's", async () => {
  const { isOwnDraft } =
    await import("../../server/managed/mcp/design-tools.mjs");
  const own = (id) => isOwnDraft(ACTOR, DOCUMENTS[id]);
  assert.equal(own(DRAFT), true);
  assert.equal(own(NEW_THEME), true);
  assert.equal(own(NEW_DOCUMENT_DESIGN), true);
  // Published: drafted from, even when the person owns it.
  assert.equal(own(OWNED_PUBLISHED), false);
  assert.equal(own(PUBLISHED), false);
  // Someone else's never-published document is not the person's draft.
  assert.equal(
    isOwnDraft(ACTOR, { ...DOCUMENTS[NEW_THEME], ownerId: OTHER }),
    false,
  );
  assert.equal(isOwnDraft({}, DOCUMENTS[NEW_THEME]), false);
  assert.equal(isOwnDraft(ACTOR, undefined), false);
});

test("write saves into the person's new shared draft as into a private one", async () => {
  for (const [documentId, kind, text] of [
    [
      DRAFT,
      "theme",
      "theme: harbour\nversion: 1.1.0\nextends: base\nlabel: Harbour\n",
    ],
    [
      NEW_THEME,
      "theme",
      "theme: harbour\nversion: 1.0.0\nextends: base\nlabel: Harbour\n",
    ],
    [
      NEW_DOCUMENT_DESIGN,
      "document-design",
      "design: memo\nversion: 1.0.0\ntheme: base\nfamily: plain\nlabel: Memo\n",
    ],
  ]) {
    const { tool, calls } = await facadeOf();
    const result = await run(tool, {
      verb: "write",
      documentId,
      expectedRevision: HEAD,
      text,
      summary: "Next",
    });
    assert.deepEqual(names(calls), [
      "getDocument",
      "saveRevision",
      "packageBump",
      "saveRevision",
    ]);
    const [, check] = calls[1];
    const [, saved] = calls[3];
    assert.equal(check.dryRun, true);
    assert.equal(saved.dryRun, undefined);
    for (const call of [check, saved]) {
      assert.equal(call.documentId, documentId);
      assert.equal(call.input.yaml, text);
      assert.equal(call.input.expectedRevisionId, HEAD);
      assert.equal(call.input.schemaVersion, assetKind(kind).schemaVersion);
      assert.equal(call.ifMatch, ETAG);
    }
    assert.equal(result.verb, "write");
    assert.equal(result.kind, kind);
    assert.equal(result.draft.documentId, documentId);
    assert.equal(result.draft.created, false);
    assert.equal(result.revision.id, NEW_REVISION);
    assert.equal(result.revision.yaml, undefined);
    // A never-published draft goes into its Design section.
    if (documentId !== DRAFT) assert.match(result.next, /targetFolderId/);
  }
});

test("write of a published design, owned or not, drafts it first", async () => {
  for (const documentId of [PUBLISHED, OWNED_PUBLISHED]) {
    const { tool, calls } = await facadeOf();
    const result = await run(tool, {
      verb: "write",
      documentId,
      expectedRevision: HEAD,
      text: "theme: harbour\nversion: 2.0.0\nextends: base\nlabel: Harbour\n",
    });
    assert.deepEqual(names(calls), [
      "getDocument",
      "saveRevision",
      "createDesignDraft",
      "getDocument",
      "packageBump",
      "saveRevision",
    ]);
    assert.equal(calls[1][1].dryRun, true);
    assert.equal(calls[1][1].documentId, documentId);
    assert.deepEqual(calls[2][1].input, { sourcePublicationId: PUBLICATION });
    assert.equal(calls[5][1].documentId, DRAFT);
    assert.equal(result.draft.created, true);
    assert.match(result.next, new RegExp(`targetDocumentId ${documentId}`));
  }
});

test("write with dryRun checks the text and stores nothing", async () => {
  const valid = await facadeOf();
  const checked = await run(valid.tool, {
    verb: "write",
    documentId: NEW_DOCUMENT_DESIGN,
    expectedRevision: HEAD,
    text: "design: memo\nversion: 1.0.0\ntheme: base\nfamily: plain\nlabel: Memo\n",
    dryRun: true,
  });
  assert.deepEqual(names(valid.calls), [
    "getDocument",
    "saveRevision",
    "packageBump",
  ]);
  assert.equal(valid.calls[1][1].dryRun, true);
  assert.equal(checked.dryRun, true);
  assert.equal(checked.valid, true);
  assert.equal(checked.kind, "document-design");
  assert.equal(checked.name, "memo");
  assert.equal(checked.diagnosticCount, 0);
  // A published design is checked in place: no draft is made.
  const published = await facadeOf();
  await run(published.tool, {
    verb: "write",
    documentId: PUBLISHED,
    expectedRevision: HEAD,
    text: "theme: harbour\nversion: 2.0.0\nextends: base\nlabel: Harbour\n",
    dryRun: true,
  });
  assert.deepEqual(names(published.calls), ["getDocument", "saveRevision"]);
  // An invalid text: valid false with the text's own diagnostics, still nothing stored.
  const refused = new StoreError("invalid-content");
  refused.diagnostics = [];
  const invalid = await facadeOf({ answers: { saveRevision: refused } });
  const answer = await run(invalid.tool, {
    verb: "write",
    documentId: NEW_DOCUMENT_DESIGN,
    expectedRevision: HEAD,
    text: "design: memo\nversion: 1.0.0\ntheme: base\nfamily: scroll\nlabel: Memo\n",
    dryRun: true,
  });
  assert.deepEqual(names(invalid.calls), ["getDocument", "saveRevision"]);
  assert.equal(answer.valid, false);
  assert.ok(answer.diagnosticCount > 0);
  assert.ok(answer.diagnostics.some((d) => d.path.includes("family")));
});

test("write refuses another kind, a stale revision and an invalid text before storing", async () => {
  const other = await facadeOf();
  await assert.rejects(
    run(other.tool, {
      verb: "write",
      documentId: DIAGRAM,
      expectedRevision: HEAD,
      text: "x: 1\n",
    }),
    { name: "StoreError", code: "not-found" },
  );
  assert.deepEqual(names(other.calls), ["getDocument"]);
  const stale = await facadeOf();
  await assert.rejects(
    run(stale.tool, {
      verb: "write",
      documentId: NEW_THEME,
      expectedRevision: NEW_REVISION,
      text: "theme: harbour\n",
    }),
    { name: "StoreError", code: "conflict" },
  );
  assert.deepEqual(names(stale.calls), ["getDocument"]);
  const refused = new StoreError("invalid-content");
  refused.diagnostics = [];
  const invalid = await facadeOf({ answers: { saveRevision: refused } });
  const state = {};
  await assert.rejects(
    invalid.tool.run({
      actor: ACTOR,
      args: {
        verb: "write",
        documentId: NEW_THEME,
        expectedRevision: HEAD,
        text: "theme: harbour\nversion: nope\n",
      },
      requestId: "req-1",
      state,
    }),
    { name: "StoreError", code: "invalid-content" },
  );
  assert.deepEqual(names(invalid.calls), ["getDocument", "saveRevision"]);
  const extra = invalid.tool.errorExtra(state);
  assert.equal(extra.valid, false);
  assert.ok(extra.diagnosticCount > 0);
});

// DG-547: the theme package over MCP.

const PACKAGE = "12121212-1212-4212-8212-121212121212";
const PACKAGE_DRAFT = "13131313-1313-4313-8313-131313131313";
const PACKAGE_HEAD = "14141414-1414-4414-8414-141414141414";
const PACKAGE_PUBLICATION = "15151515-1515-4515-8515-151515151515";
const PACKAGE_TEXT =
  "package: harbour\nlabel: Harbour\nversion: 1.1.0\ntheme: harbour\ntheme-version: 1.1.0\n";
const THEME_TEXT =
  "theme: harbour\nversion: 1.1.0\nextends: base\nlabel: Harbour\n";
const bumpOf = (over = {}) => ({
  packageId: PACKAGE,
  packageDraftId: PACKAGE_DRAFT,
  packageDraftRevisionId: PACKAGE_HEAD,
  expectedPublicationId: PACKAGE_PUBLICATION,
  ok: true,
  name: "harbour",
  currentVersion: "1.0.0",
  proposedVersion: "1.1.0",
  required: "patch",
  suggestedVersion: "1.1.0",
  problems: [],
  members: [],
  ...over,
});

test("DG-547: area lists the packages and draft opens one by its packageId", async () => {
  const released = [{ documentId: PACKAGE, name: "harbour", version: "1.0.0" }];
  const { tool, calls } = await facadeOf({
    answers: {
      designArea: {
        root: { value: { id: "root", slot: "design-root" }, etag: ETAG },
        viewer: { administrator: false, sections: [] },
        defaults: { theme: "corporate" },
        packages: released,
        items: [],
      },
      createDesignDraft: {
        value: {
          documentId: PACKAGE_DRAFT,
          kind: "design-package",
          packageDraftId: null,
        },
        etag: ETAG,
      },
    },
  });
  assert.deepEqual((await run(tool, { verb: "area" })).packages, released);
  const draft = await run(tool, { verb: "draft", packageId: PACKAGE });
  assert.equal(draft.documentId, PACKAGE_DRAFT);
  assert.deepEqual(
    calls.find(([name]) => name === "createDesignDraft")[1].input,
    { packageId: PACKAGE },
  );
});

test("DG-629: a copy's draft answers the publication it was copied from", async () => {
  const { tool } = await facadeOf({
    answers: {
      createDesignDraft: {
        value: {
          documentId: PACKAGE_DRAFT,
          kind: "design-package",
          packageDraftId: null,
          copiedFromPublicationId: PUBLICATION,
        },
        etag: ETAG,
      },
    },
  });
  const draft = await run(tool, {
    verb: "draft",
    packageId: PACKAGE,
    asNew: { name: "harbour-two", label: "Harbour two" },
  });
  assert.equal(draft.copiedFromPublicationId, PUBLICATION);
  // Both verbs say so in their descriptions.
  for (const verb of ["draft", "read"])
    assert.match(tool.facade.verbs[verb].summary, /copiedFromPublicationId/);
});

test("DG-548: draft passes every empty start and every copy under a new name to the service", async () => {
  const named = { name: "harbour-two", label: "Harbour two" };
  for (const input of [
    { newStoryDesign: named },
    { newPackage: named },
    { sourcePublicationId: PUBLICATION, asNew: named },
    { packageId: PACKAGE, asNew: named },
    { newStoryDesign: named, packageDraftId: PACKAGE_DRAFT },
    { newDocumentDesign: named, packageDraftId: PACKAGE_DRAFT },
  ]) {
    const { tool, calls } = await facadeOf();
    await run(tool, { verb: "draft", ...input });
    assert.deepEqual(
      calls.find(([name]) => name === "createDesignDraft")[1].input,
      input,
    );
  }
});

test("DG-548: a package that is not published yet is proposed into Design › Themes", async () => {
  const { tool } = await facadeOf({
    answers: {
      packageBump: bumpOf({
        packageId: null,
        expectedPublicationId: null,
        currentVersion: null,
      }),
    },
  });
  const written = await run(tool, {
    verb: "write",
    documentId: DRAFT,
    expectedRevision: HEAD,
    text: THEME_TEXT,
  });
  for (const part of [
    "targetFolderId Design › Themes",
    `submittedDocumentId ${PACKAGE_DRAFT}`,
    `submittedRevisionId ${PACKAGE_HEAD}`,
    "expectedPublicationId null",
  ])
    assert.ok(written.next.includes(part), `${part} in ${written.next}`);
  assert.ok(!written.next.includes("targetDocumentId"), written.next);
});

test("DG-547: a write into a packaged design's draft proposes the package, never the design", async () => {
  const { tool, calls } = await facadeOf({
    answers: { packageBump: bumpOf() },
  });
  const args = {
    verb: "write",
    documentId: DRAFT,
    expectedRevision: HEAD,
    text: THEME_TEXT,
  };
  const dry = await run(tool, { ...args, dryRun: true });
  assert.deepEqual(dry.packageBump, bumpOf());
  // The plan is asked for the text being written, which no revision holds yet.
  assert.deepEqual(calls.at(-1), [
    "packageBump",
    { actor: ACTOR, documentId: DRAFT, text: THEME_TEXT },
  ]);
  const written = await run(tool, args);
  assert.deepEqual(written.packageBump, bumpOf());
  for (const id of [
    `targetDocumentId ${PACKAGE}`,
    `submittedDocumentId ${PACKAGE_DRAFT}`,
    `submittedRevisionId ${PACKAGE_HEAD}`,
    `expectedPublicationId ${PACKAGE_PUBLICATION}`,
  ])
    assert.ok(written.next.includes(id), `${id} in ${written.next}`);
  assert.ok(!written.next.includes(`submittedDocumentId ${DRAFT}`));
});

test("DG-547: a package number that is too small names the problem and the package draft, not the design's version", async () => {
  const problem = "Package harbour needs a major version: use 2.0.0.";
  const { tool } = await facadeOf({
    answers: {
      packageBump: bumpOf({
        ok: false,
        required: "major",
        suggestedVersion: "2.0.0",
        problems: [problem],
      }),
    },
  });
  for (const dryRun of [true, undefined]) {
    const answer = await run(tool, {
      verb: "write",
      documentId: DRAFT,
      expectedRevision: HEAD,
      text: THEME_TEXT,
      ...(dryRun ? { dryRun } : {}),
    });
    assert.ok(answer.next.includes(problem));
    assert.ok(answer.next.includes(`documentId ${PACKAGE_DRAFT}`));
  }
});

test("DG-547: a package draft is written as a design is, and proposed at the revision just saved", async () => {
  const { tool } = await facadeOf({
    answers: {
      getDocument: {
        value: {
          id: PACKAGE_DRAFT,
          kind: "design-package",
          visibility: "private",
          ownerId: PERSON,
          headRevisionId: HEAD,
          publicationId: null,
        },
        etag: ETAG,
      },
      packageBump: bumpOf(),
    },
    text: PACKAGE_TEXT,
  });
  const written = await run(tool, {
    verb: "write",
    documentId: PACKAGE_DRAFT,
    expectedRevision: HEAD,
    text: PACKAGE_TEXT,
  });
  assert.equal(written.kind, "design-package");
  assert.equal(written.name, "harbour");
  assert.equal(written.version, "1.1.0");
  assert.ok(written.next.includes(`submittedRevisionId ${NEW_REVISION}`));
  const read = await run(tool, { verb: "read", documentId: PACKAGE_DRAFT });
  assert.equal(read.kind, "design-package");
  assert.equal(read.text, PACKAGE_TEXT);
  assert.equal(read.draft, true);
});

test("DG-547: writing a published packaged design never overwrites an open draft with other changes", async () => {
  const open = (text) =>
    facadeOf({
      text,
      answers: {
        createDesignDraft: {
          value: {
            documentId: DRAFT,
            kind: "theme",
            packageDraftId: PACKAGE_DRAFT,
          },
          etag: ETAG,
          existing: true,
        },
        packageBump: bumpOf(),
      },
    });
  const args = {
    verb: "write",
    documentId: PUBLISHED,
    expectedRevision: HEAD,
    text: THEME_TEXT,
  };
  const changed = await open(DRAFT_TEXT);
  await assert.rejects(run(changed.tool, args), (error) => {
    assert.equal(error.name, "ToolArgumentError");
    assert.match(JSON.stringify(error.issues ?? error.message), /open draft/);
    return true;
  });
  // Only the check ran: no save without dryRun.
  assert.deepEqual(
    changed.calls
      .filter(([name]) => name === "saveRevision")
      .map(([, input]) => input.dryRun),
    [true],
  );
  // A draft that still holds the published text is written, and is not called new.
  const untouched = await open(PUBLISHED_TEXT);
  const written = await run(untouched.tool, args);
  assert.equal(written.draft.created, false);
  assert.equal(written.draft.packageDraftId, PACKAGE_DRAFT);
  assert.equal(written.draft.documentId, DRAFT);
});

test("artwork-add works on the person's new shared theme draft", async () => {
  const { tool, calls } = await facadeOf();
  const result = await run(tool, {
    verb: "artwork-add",
    documentId: NEW_THEME,
    expectedRevision: HEAD,
    name: "Mark",
    data: PNG_BASE64,
    mediaType: "image/png",
  });
  assert.deepEqual(names(calls), [
    "getDocument",
    "getRevision",
    "uploadArtwork",
    "saveRevision",
  ]);
  assert.equal(result.slug, "mark");
  const listed = await run(tool, {
    verb: "artwork-list",
    documentId: NEW_THEME,
  });
  assert.equal(listed.draft, true);
});

test("read gives a design's whole live text for any of the three kinds", async () => {
  const { tool } = await facadeOf();
  const own = await run(tool, { verb: "read", documentId: NEW_THEME });
  assert.equal(own.kind, "theme");
  assert.equal(own.draft, true);
  assert.equal(own.text, DRAFT_TEXT);
  assert.equal(own.revisionId, HEAD);
  const published = await run(tool, { verb: "read", documentId: PUBLISHED });
  assert.equal(published.draft, false);
  assert.equal(published.text, PUBLISHED_TEXT);
  const designDoc = await run(tool, {
    verb: "read",
    documentId: NEW_DOCUMENT_DESIGN,
  });
  assert.equal(designDoc.kind, "document-design");
  await assert.rejects(run(tool, { verb: "read", documentId: DIAGRAM }), {
    name: "StoreError",
    code: "not-found",
  });
});

// DG-603: read part overview answers a design system through the same read service as
// GET /api/v1/design-systems; any other part is invalid-request naming overview.
test("read part overview gives a design system's overview or the list, through the route's service", async () => {
  const { tool, calls } = await facadeOf();
  const one = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "overview",
  });
  assert.equal(one.id, PUBLISHED);
  assert.deepEqual(calls.at(-1), [
    "designSystem",
    { actor: ACTOR, system: PUBLISHED },
  ]);
  const base = await run(tool, {
    verb: "read",
    documentId: "base",
    part: "overview",
  });
  assert.equal(base.id, "base");
  const list = await run(tool, { verb: "read", part: "overview" });
  assert.equal(list.systems[0].id, "base");
  assert.deepEqual(calls.at(-1), ["designSystems", { actor: ACTOR }]);
  assert.ok(!names(calls).includes("getDocument"));
});

test("read refuses another part, base without part, and base on every other verb", async () => {
  const { tool, calls } = await facadeOf();
  await assert.rejects(
    run(tool, { verb: "read", documentId: PUBLISHED, part: "swatches" }),
    (error) =>
      error.name === "ToolArgumentError" &&
      error.issues.some((d) =>
        /supported values are overview, colours, type, artwork, logos, slides, documents, diagrams, usage, design-md, css, tokens-json, brand-pack\./.test(
          d,
        ),
      ),
  );
  for (const part of [
    "colours",
    "type",
    "artwork",
    "logos",
    "usage",
    "design-md",
    "css",
    "tokens-json",
    "brand-pack",
  ])
    await assert.rejects(
      run(tool, { verb: "read", part }),
      (error) =>
        error.name === "ToolArgumentError" &&
        error.issues.some((d) => /reads one design system/.test(d)),
      `part ${part} without documentId is refused before any read`,
    );
  await assert.rejects(run(tool, { verb: "read", documentId: "base" }), {
    name: "ToolArgumentError",
  });
  assert.deepEqual(names(calls), []);
  const write = tool.inputSchema.allOf.find(
    (branch) => branch.if.properties.verb.const === "write",
  );
  assert.ok(!new RegExp(write.then.properties.documentId.pattern).test("base"));
  // DG-608: impact's documentId is a draft, never base (reviewer F2).
  const impact = tool.inputSchema.allOf.find(
    (branch) => branch.if.properties.verb.const === "impact",
  );
  assert.ok(
    !new RegExp(impact.then.properties.documentId.pattern).test("base"),
  );
  const read = tool.inputSchema.allOf.find(
    (branch) => branch.if.properties.verb.const === "read",
  );
  assert.equal(read.then.properties.documentId, undefined);
  assert.match(
    "base",
    new RegExp(tool.inputSchema.properties.documentId.pattern),
  );
  assert.deepEqual(read.then.required, []);
});

// DG-604: read part colours or type answers that one part of the same design system read.
test("read part colours and part type give that part of the design system, through the route's service", async () => {
  const { tool, calls } = await facadeOf();
  const colours = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "colours",
  });
  assert.deepEqual(calls.at(-1), [
    "designSystem",
    { actor: ACTOR, system: PUBLISHED },
  ]);
  assert.equal(colours.id, PUBLISHED);
  assert.equal(colours.label, "Harbour");
  assert.equal(colours.version, "1.2.0");
  assert.deepEqual(colours.colours, { families: [], pairs: {}, base: null });
  assert.equal(colours.type, undefined, "only the part asked for");
  assert.equal(colours.health, undefined);
  const type = await run(tool, {
    verb: "read",
    documentId: "base",
    part: "type",
  });
  assert.equal(type.id, "base");
  assert.deepEqual(type.type.surfaces, ["slides"]);
  assert.equal(type.colours, undefined);
  assert.ok(!names(calls).includes("getDocument"));
});

// DG-605: read part artwork or logos answers that one part of the same design system read,
// and every design system read (overview or a part) matches the tool's declared output
// schema, which a client may check structuredContent against (the parts are objects).
test("read part artwork and part logos give that part of the design system, and every system read matches the output schema", async () => {
  const { tool, calls } = await facadeOf();
  const output = compileInput(tool.outputSchema).validate;
  const { DESIGN_SYSTEM_PARTS } = await facadeModule();
  const artwork = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "artwork",
  });
  assert.deepEqual(calls.at(-1), [
    "designSystem",
    { actor: ACTOR, system: PUBLISHED },
  ]);
  assert.equal(artwork.id, PUBLISHED);
  assert.equal(artwork.label, "Harbour");
  assert.equal(artwork.version, "1.2.0");
  assert.deepEqual(artwork.artwork, { total: 0, kinds: [] });
  assert.equal(artwork.logos, undefined, "only the part asked for");
  assert.equal(artwork.health, undefined);
  const logos = await run(tool, {
    verb: "read",
    documentId: "base",
    part: "logos",
  });
  assert.equal(logos.id, "base");
  assert.equal(logos.logos.light, null);
  assert.equal(logos.logos.minWidth, 80);
  assert.equal(logos.artwork, undefined);
  assert.ok(!names(calls).includes("getDocument"));
  for (const documentId of [PUBLISHED, "base"])
    for (const part of DESIGN_SYSTEM_PARTS) {
      const result = await run(tool, { verb: "read", documentId, part });
      assert.ok(
        output({ ...result, verb: "read" }),
        `${documentId} part ${part} matches the declared output schema`,
      );
    }
});

test("read part artwork passes usage, author and colours through, null where not measured, and matches the output schema (DG-605)", async () => {
  const piece = (id, extra) => ({
    id,
    label: id,
    kind: "element",
    format: "svg",
    description: null,
    anchor: { position: null, bleed: false },
    grounds: {
      light: { url: "/a", shown: true },
      dark: { url: "/a", shown: true },
    },
    download: { url: "/a", filename: `${id}.svg` },
    ...extra,
  });
  const measured = piece("arcs", {
    colours: { followsTheme: false, swatches: ["#1a6baa"] },
    usage: {
      count: 7,
      assets: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          kind: "document",
          title: "Report",
        },
      ],
    },
    author: { id: "u1", name: "Luca" },
  });
  const unmeasured = piece("lines", {
    colours: null,
    usage: null,
    author: null,
  });
  const { tool } = await facadeOf({
    answers: {
      designSystem: {
        id: PUBLISHED,
        name: "harbour",
        label: "Harbour",
        version: "1.2.0",
        artwork: {
          total: 2,
          kinds: [
            {
              kind: "element",
              label: "Elements",
              count: 2,
              pieces: [measured, unmeasured],
            },
          ],
        },
      },
    },
  });
  const output = compileInput(tool.outputSchema).validate;
  const result = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "artwork",
  });
  const [arcs, lines] = result.artwork.kinds[0].pieces;
  assert.deepEqual(arcs.usage, measured.usage);
  assert.deepEqual(arcs.author, measured.author);
  assert.deepEqual(arcs.colours, measured.colours);
  assert.equal(lines.usage, null, "unmeasured usage is null, never zero");
  assert.equal(lines.author, null);
  assert.equal(lines.colours, null);
  assert.ok(output({ ...result, verb: "read" }), "matches the output schema");
  // The schema refuses a usage list longer than the five the server names.
  const tooMany = structuredClone(result);
  tooMany.artwork.kinds[0].pieces[0].usage.assets = Array(6).fill(
    measured.usage.assets[0],
  );
  assert.equal(output({ ...tooMany, verb: "read" }), false);
});

test("read part overview maps an unreadable design system to not-found", async () => {
  const { tool } = await facadeOf({
    answers: { designSystem: new StoreError("not-found") },
  });
  await assert.rejects(
    run(tool, { verb: "read", documentId: PUBLISHED, part: "overview" }),
    { code: "not-found" },
  );
});

// DG-606: read part slides, documents or diagrams answers that one part of the same design
// system read, with base allowed, and nothing else of the overview.
test("read part slides, documents and diagrams give that part of the design system", async () => {
  const { tool, calls } = await facadeOf();
  const output = compileInput(tool.outputSchema).validate;
  const { DESIGN_SYSTEM_PARTS } = await facadeModule();
  assert.deepEqual(
    ["slides", "documents", "diagrams"].filter((part) =>
      DESIGN_SYSTEM_PARTS.includes(part),
    ),
    ["slides", "documents", "diagrams"],
  );
  const slides = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "slides",
  });
  assert.deepEqual(calls.at(-1), [
    "designSystem",
    { actor: ACTOR, system: PUBLISHED },
  ]);
  assert.deepEqual(slides.slides, { layoutCount: 0, designs: [] });
  assert.equal(slides.label, "Harbour");
  assert.equal(slides.documents, undefined, "only the part asked for");
  assert.equal(slides.logos, undefined);
  const documents = await run(tool, {
    verb: "read",
    documentId: "base",
    part: "documents",
  });
  assert.equal(documents.id, "base");
  assert.deepEqual(documents.documents, { designs: [], total: 0 });
  assert.equal(documents.slides, undefined);
  const diagrams = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "diagrams",
  });
  assert.equal(diagrams.diagrams.lens, "technical");
  assert.equal(diagrams.diagrams.counts.zones, 0);
  assert.equal(diagrams.diagrams.zones.accentHeight, 2);
  assert.equal(diagrams.colours, undefined);
  for (const result of [slides, documents, diagrams])
    assert.ok(output({ ...result, verb: "read" }));
  // A part read without a design system says so instead of listing the systems.
  await assert.rejects(run(tool, { verb: "read", part: "diagrams" }), {
    name: "ToolArgumentError",
  });
});

// DG-607: read part usage answers the usage and health of the same design system read, and read
// part design-md answers that read written as DESIGN.md, the text the export route downloads.
test("read part usage and part design-md give the usage and health, and the DESIGN.md text", async () => {
  const { tool, calls } = await facadeOf();
  const output = compileInput(tool.outputSchema).validate;
  const { DESIGN_SYSTEM_PARTS } = await facadeModule();
  assert.deepEqual(
    ["usage", "design-md"].filter((part) => DESIGN_SYSTEM_PARTS.includes(part)),
    ["usage", "design-md"],
  );
  const usage = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "usage",
  });
  assert.deepEqual(calls.at(-1), [
    "designSystem",
    { actor: ACTOR, system: PUBLISHED },
  ]);
  assert.deepEqual(usage.usage, { total: 0, byVersion: [], byKind: [] });
  assert.deepEqual(usage.health, []);
  assert.equal(usage.label, "Harbour");
  assert.equal(usage.version, "1.2.0");
  assert.equal(usage.colours, undefined, "only the part asked for");
  assert.equal(usage.text, undefined);
  const designMd = await run(tool, {
    verb: "read",
    documentId: "base",
    part: "design-md",
  });
  assert.deepEqual(calls.at(-1), [
    "designSystem",
    { actor: ACTOR, system: "base" },
  ]);
  assert.equal(designMd.id, "base");
  assert.equal(designMd.label, "Harbour");
  assert.equal(designMd.version, "1.2.0");
  assert.equal(typeof designMd.text, "string");
  assert.ok(designMd.text.startsWith("# Harbour (version 1.2.0)\n"));
  assert.match(designMd.text, /\n## Colours\n/);
  assert.match(designMd.text, /\n- Logo clear space: Half its height\n/);
  assert.match(designMd.text, /\n- Logo minimum width: 80 px\.\n/);
  assert.equal(designMd.usage, undefined, "only the part asked for");
  assert.equal(designMd.logos, undefined);
  for (const result of [usage, designMd])
    assert.ok(output({ ...result, verb: "read" }));
  assert.ok(!names(calls).includes("getDocument"));
});

test("read part design-md writes exactly what the export module writes for the same read", async () => {
  const { designMdOf } = await import("../../server/managed/design-md.mjs");
  const system = {
    id: PUBLISHED,
    name: "harbour",
    label: "Harbour | Blue",
    version: "2.0.0",
    description: "Calm.",
    colours: {
      families: [
        {
          groups: [
            {
              rows: [
                {
                  role: "accent",
                  label: "Accent",
                  light: { hex: "#1a6fb0" },
                  dark: { hex: "#5aa9e6" },
                },
              ],
            },
          ],
        },
      ],
    },
  };
  const { tool } = await facadeOf({ answers: { designSystem: system } });
  const result = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "design-md",
  });
  assert.equal(result.text, designMdOf(system));
  assert.ok(
    result.text.includes("| accent | Accent | \\#1a6fb0 | \\#5aa9e6 |"),
  );
  assert.ok(result.text.startsWith("# Harbour \\| Blue (version 2.0.0)\n"));
});

test("read part usage and part design-md map an unreadable design system to not-found", async () => {
  const { tool } = await facadeOf({
    answers: { designSystem: new StoreError("not-found") },
  });
  for (const part of ["usage", "design-md"])
    await assert.rejects(
      run(tool, { verb: "read", documentId: PUBLISHED, part }),
      { code: "not-found" },
      part,
    );
});

// DG-628: the design system exports over MCP. css and tokens-json are the export module's text
// for the same read; brand-pack lists the pack the export read builds, and names the GET path.
test("read part css and part tokens-json write exactly what the export module writes", async () => {
  const { designCssOf, designTokensOf } =
    await import("../../server/managed/design-export.mjs");
  const system = {
    id: PUBLISHED,
    name: "harbour",
    label: "Harbour",
    version: "2.0.0",
    colours: {
      families: [
        {
          groups: [
            {
              rows: [
                {
                  role: "brand.accent",
                  label: "Accent",
                  light: { hex: "#1a6fb0" },
                  dark: { hex: "#5aa9e6" },
                },
              ],
            },
          ],
        },
      ],
    },
  };
  const { tool, calls } = await facadeOf({
    answers: { designSystem: system },
  });
  const output = compileInput(tool.outputSchema).validate;
  const css = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "css",
  });
  assert.equal(css.text, designCssOf(system));
  assert.match(css.text, /\n {2}--color-brand-accent: #1a6fb0;\n/);
  assert.match(css.text, /\n {4}--color-brand-accent: #5aa9e6;\n/);
  const tokens = await run(tool, {
    verb: "read",
    documentId: "base",
    part: "tokens-json",
  });
  assert.equal(tokens.text, designTokensOf(system));
  assert.equal(
    JSON.parse(tokens.text).color.dark.brand.accent.$value.hex,
    "#5aa9e6",
  );
  for (const result of [css, tokens]) {
    assert.equal(result.label, "Harbour");
    assert.equal(result.version, "2.0.0");
    assert.equal(result.colours, undefined, "only the part asked for");
    assert.ok(output({ ...result, verb: "read" }));
  }
  assert.deepEqual(names(calls), ["designSystem", "designSystem"]);
  assert.deepEqual(calls.at(-1), [
    "designSystem",
    { actor: ACTOR, system: "base" },
  ]);
});

test("read part brand-pack lists the export read's pack and names its GET path, never its bytes", async () => {
  const { tool, calls } = await facadeOf();
  const output = compileInput(tool.outputSchema).validate;
  const pack = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "brand-pack",
  });
  assert.deepEqual(names(calls), ["designSystem", "designSystemExport"]);
  assert.deepEqual(calls.at(-1), [
    "designSystemExport",
    { actor: ACTOR, system: PUBLISHED, format: "brand-pack" },
  ]);
  assert.equal(pack.id, PUBLISHED);
  assert.equal(pack.label, "Harbour");
  assert.equal(pack.files.length, 2);
  assert.equal(pack.notCarried[0].kind, "logo");
  assert.equal(pack.bytes, 321);
  assert.equal(pack.archive, undefined, "the archive is not in the answer");
  assert.deepEqual(pack.download, {
    path: `/api/v1/design-systems/${PUBLISHED}/export?format=brand-pack`,
    mediaType: "application/zip",
    filename: "brand-pack.zip",
    note: pack.download.note,
  });
  assert.ok(output({ ...pack, verb: "read" }));
});

test("read part brand-pack past its bound is request-too-large; an unreadable system not-found", async () => {
  const { BrandPackTooLargeError } =
    await import("../../server/managed/design-export.mjs");
  const { tool } = await facadeOf({
    answers: { designSystemExport: new BrandPackTooLargeError(1024) },
  });
  const error = await run(tool, {
    verb: "read",
    documentId: PUBLISHED,
    part: "brand-pack",
  }).then(
    () => assert.fail("the pack was refused"),
    (failure) => failure,
  );
  const failure = toolFailure(error, tool.mapErrorFor({ verb: "read" }));
  assert.equal(failure.status, 413);
  assert.equal(failure.code, "request-too-large");
  assert.ok(TOOL_ERROR_CODES.includes(failure.code), failure.code);
  assert.ok(tool.facade.verbs.read.errors.includes("request-too-large"));
  const unreadable = await facadeOf({
    answers: { designSystem: new StoreError("not-found") },
  });
  for (const part of ["css", "tokens-json", "brand-pack"])
    await assert.rejects(
      run(unreadable.tool, { verb: "read", documentId: PUBLISHED, part }),
      { code: "not-found" },
      part,
    );
});

// DG-611: a design system in a Personal or team folder.
const FOLDER = "17171717-1717-4717-8717-171717171717";
const PACKAGE_REVISION = "18181818-1818-4818-8818-181818181818";
const RETRY_KEY = "19191919-1919-4919-8919-191919191919";

test("DG-611: draft with newPackage and folderId starts the design system in that folder", async () => {
  const { tool, calls } = await facadeOf();
  const newPackage = { name: "harbour", label: "Harbour" };
  await run(tool, { verb: "draft", newPackage, folderId: FOLDER });
  assert.deepEqual(calls, [
    [
      "createDesignDraft",
      {
        actor: ACTOR,
        input: { newPackage, folderId: FOLDER },
        requestId: "req-1",
      },
    ],
  ]);
  const { validate } = compileInput(tool.inputSchema);
  assert.equal(validate({ verb: "draft", newPackage, folderId: FOLDER }), true);
  assert.equal(
    validate({ verb: "draft", newPackage, folderId: "not-an-id" }),
    false,
  );
});

test("DG-611: publish calls the publish route's service with the retry key and answers the publication", async () => {
  const { tool, calls } = await facadeOf();
  const spec = tool.facade.verbs.publish;
  assert.equal(spec.hint, "write");
  assert.equal(spec.retry, "service");
  assert.equal(tool.writeFor({ verb: "publish" }), true);
  assert.equal(tool.costFor({ verb: "publish" }), 5);
  const answer = await run(tool, {
    verb: "publish",
    packageId: PACKAGE,
    submittedRevisionId: PACKAGE_REVISION,
    expectedPublicationId: null,
    summary: "First version",
    idempotencyKey: RETRY_KEY,
  });
  assert.deepEqual(calls, [
    [
      "publishFolderSystem",
      {
        actor: ACTOR,
        systemId: PACKAGE,
        input: {
          submittedRevisionId: PACKAGE_REVISION,
          expectedPublicationId: null,
          summary: "First version",
        },
        idempotencyKey: RETRY_KEY,
        requestId: "req-1",
      },
    ],
  ]);
  assert.deepEqual(answer, {
    verb: "publish",
    publication: { id: PUBLICATION, documentId: PACKAGE },
    etag: '"p-1"',
  });
  const output = compileInput(tool.outputSchema).validate;
  assert.ok(output(answer));
  // No summary is the route's empty summary.
  const plain = await facadeOf();
  await run(plain.tool, {
    verb: "publish",
    packageId: PACKAGE,
    submittedRevisionId: PACKAGE_REVISION,
    expectedPublicationId: PACKAGE_PUBLICATION,
  });
  assert.equal(plain.calls[0][1].input.summary, "");
  assert.equal(
    plain.calls[0][1].input.expectedPublicationId,
    PACKAGE_PUBLICATION,
  );
  // The strict request model refuses before the service runs, as the route does.
  const refused = await facadeOf();
  await assert.rejects(
    run(refused.tool, {
      verb: "publish",
      packageId: PACKAGE,
      submittedRevisionId: PACKAGE_REVISION,
      expectedPublicationId: null,
      summary: "a\u0000b",
    }),
    { name: "StoreError", code: "invalid-input" },
  );
  assert.equal(refused.calls.length, 0);
  const { validate } = compileInput(tool.inputSchema);
  const publish = {
    verb: "publish",
    packageId: PACKAGE,
    submittedRevisionId: PACKAGE_REVISION,
    expectedPublicationId: null,
  };
  assert.equal(validate(publish), true);
  for (const key of [
    "packageId",
    "submittedRevisionId",
    "expectedPublicationId",
  ]) {
    const { [key]: _gone, ...without } = publish;
    assert.equal(validate(without), false, key);
  }
  assert.equal(validate({ ...publish, folderId: FOLDER }), false);
});

test("DG-611: folder-get, folder-set and folder-clear call the folder routes' services", async () => {
  const { tool, calls } = await facadeOf();
  assert.equal(tool.facade.verbs["folder-get"].hint, "read");
  assert.equal(tool.writeFor({ verb: "folder-get" }), false);
  for (const verb of ["folder-set", "folder-clear"]) {
    // A repeat leaves the same setting: an idempotent write, no retry key; never
    // destructive (it removes a setting, not content).
    assert.equal(tool.facade.verbs[verb].hint, "write", verb);
    assert.equal(tool.facade.verbs[verb].idempotent, true, verb);
    assert.equal(tool.writeFor({ verb }), true, verb);
  }
  assert.equal(tool.annotations.destructiveHint, false);
  const output = compileInput(tool.outputSchema).validate;
  const read = await run(tool, { verb: "folder-get", folderId: FOLDER });
  assert.deepEqual(read, {
    verb: "folder-get",
    folderId: FOLDER,
    own: null,
    nearest: null,
  });
  const set = await run(tool, {
    verb: "folder-set",
    folderId: FOLDER,
    packageId: PACKAGE,
  });
  assert.equal(set.own.packageId, PACKAGE);
  const cleared = await run(tool, { verb: "folder-clear", folderId: FOLDER });
  assert.equal(cleared.own, null);
  assert.deepEqual(calls, [
    ["getFolderDesignSystem", { actor: ACTOR, folderId: FOLDER }],
    [
      "setFolderDesignSystem",
      {
        actor: ACTOR,
        folderId: FOLDER,
        input: { packageId: PACKAGE },
        requestId: "req-1",
      },
    ],
    [
      "clearFolderDesignSystem",
      { actor: ACTOR, folderId: FOLDER, requestId: "req-1" },
    ],
  ]);
  for (const [verb, result] of [
    ["folder-get", read],
    ["folder-set", set],
    ["folder-clear", cleared],
  ])
    assert.ok(output({ ...result, verb }), verb);
  const { validate } = compileInput(tool.inputSchema);
  assert.equal(validate({ verb: "folder-get", folderId: FOLDER }), true);
  assert.equal(validate({ verb: "folder-get" }), false);
  assert.equal(
    validate({ verb: "folder-get", folderId: FOLDER, packageId: PACKAGE }),
    false,
  );
  assert.equal(validate({ verb: "folder-set", folderId: FOLDER }), false);
  assert.equal(
    validate({ verb: "folder-set", folderId: FOLDER, packageId: PACKAGE }),
    true,
  );
  assert.equal(
    validate({ verb: "folder-clear", folderId: FOLDER, packageId: PACKAGE }),
    false,
  );
  assert.equal(validate({ verb: "folder-clear", folderId: "nope" }), false);
});

test("DG-611-c (F-a2): folder-get passes include counts through; without it no include is sent", async () => {
  const { tool, calls } = await facadeOf();
  await run(tool, {
    verb: "folder-get",
    folderId: FOLDER,
    include: ["counts"],
  });
  await run(tool, { verb: "folder-get", folderId: FOLDER });
  assert.deepEqual(calls, [
    [
      "getFolderDesignSystem",
      { actor: ACTOR, folderId: FOLDER, include: ["counts"] },
    ],
    ["getFolderDesignSystem", { actor: ACTOR, folderId: FOLDER }],
  ]);
  const { validate } = compileInput(tool.inputSchema);
  assert.equal(
    validate({ verb: "folder-get", folderId: FOLDER, include: ["counts"] }),
    true,
  );
  for (const include of [["usage"], ["counts", "counts"], "counts"])
    assert.equal(
      validate({ verb: "folder-get", folderId: FOLDER, include }),
      false,
      JSON.stringify(include),
    );
  // Only folder-get takes it.
  assert.equal(
    validate({ verb: "folder-clear", folderId: FOLDER, include: ["counts"] }),
    false,
  );
  // The answer with counts still meets the output schema.
  const output = compileInput(tool.outputSchema).validate;
  assert.ok(
    output({
      verb: "folder-get",
      folderId: FOLDER,
      own: null,
      nearest: null,
      counts: { follow: 1, own: 0, complete: true },
    }),
  );
});

test("DG-611: without the publish or folder services the verbs are unavailable", async () => {
  const { designFacade } = await facadeModule();
  const fakes = adapters();
  const {
    getFolderDesignSystem: _g,
    setFolderDesignSystem: _s,
    clearFolderDesignSystem: _c,
    ...writes
  } = fakes.writes;
  const { publishFolderSystem: _p, ...proposals } = fakes.proposals;
  const bare = designFacade({
    ...fakes,
    writes,
    proposals,
    maxBodyBytes: 1,
  });
  for (const args of [
    {
      verb: "publish",
      packageId: PACKAGE,
      submittedRevisionId: PACKAGE_REVISION,
      expectedPublicationId: null,
    },
    { verb: "folder-get", folderId: FOLDER },
    { verb: "folder-set", folderId: FOLDER, packageId: PACKAGE },
    { verb: "folder-clear", folderId: FOLDER },
  ])
    await assert.rejects(run(bare, args), { code: "unavailable" }, args.verb);
  assert.equal(fakes.calls.length, 0);
});

// DG-608 C8: draft with colours sets a theme draft's colours by role, as the design system
// page's editor does (one guarded splice per role, one revision). Checks run before anything is
// written; K3 (lead call 2026-12-20, option c): an approved or archived draft is conflict, a
// trashed one not-found, and a draft whose proposal is open still takes changes.
const colourModule = () =>
  import("../../server/managed/mcp/design-role-colours.mjs");
const SUBMITTED = "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0";
const COLOUR_TEXT = `# The harbour theme: keep this comment.
theme: harbour
label: Harbour
brand:
  accent: "#0F62FE" # the harbour blue
  ink:
    light: "#111111"
    dark: "#EEEEEE"
artwork:
  wave:
    image: ${WAVE}
    format: svg
`;

/**
 * The facade over `adapters()` for draft with colours: `existing` answers the draft as one the
 * person already had open, `draft` changes the draft document (lineage, publishedAs, deletedAt),
 * `sourceKind` the kind of the publication's document, `liveRevision` the revision the design
 * publishes now, `text` the draft's head text (null: unreadable).
 */
async function colourFacade({
  existing = false,
  draft = {},
  sourceKind = "theme",
  liveRevision = SUBMITTED,
  createError,
  text = COLOUR_TEXT,
} = {}) {
  const { designFacade } = await facadeModule();
  const fakes = adapters({ text });
  const { calls } = fakes;
  const documents = {
    ...DOCUMENTS,
    [PUBLISHED]: { ...DOCUMENTS[PUBLISHED], kind: sourceKind },
    [DRAFT]: {
      ...DOCUMENTS[DRAFT],
      lineage: {
        sourceDocumentId: PUBLISHED,
        sourcePublicationId: PUBLICATION,
        sourceRevisionId: SUBMITTED,
      },
      publishedAs: null,
      deletedAt: null,
      ...draft,
    },
  };
  fakes.reads.getDocument = async (input) => {
    calls.push(["getDocument", input]);
    const document = documents[input.documentId];
    if (!document) throw new StoreError("not-found");
    return { value: document, etag: ETAG };
  };
  fakes.copies.createDesignDraft = async (input) => {
    calls.push(["createDesignDraft", input]);
    if (createError) throw createError;
    return {
      value: {
        documentId: DRAFT,
        kind: "theme",
        basePublicationId: PUBLICATION,
      },
      etag: ETAG,
      ...(existing ? { existing: true } : {}),
    };
  };
  fakes.proposals.getPublicationSnapshot = async (input) => {
    calls.push(["getPublicationSnapshot", input]);
    return { publication: { id: PUBLICATION, documentId: PUBLISHED } };
  };
  fakes.proposals.getPublishedDocument = async (input) => {
    calls.push(["getPublishedDocument", input]);
    return {
      value: {
        publication: { id: PUBLICATION, revisionId: liveRevision },
        snapshot: { root: { yaml: PUBLISHED_TEXT } },
      },
    };
  };
  return { tool: designFacade({ ...fakes, maxBodyBytes: 1 }), calls };
}
const refusalOf = (tool, args) =>
  run(tool, args).then(
    () => assert.fail("expected a refusal"),
    (error) => error,
  );

test("DG-608 C8: draft with colours saves every role into the new theme draft as one revision", async () => {
  const { tool, calls } = await colourFacade();
  const answer = await run(tool, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    colours: {
      "brand.accent": { light: "#ff6600", dark: "#FF6600" },
      "slide.background": { dark: "oklch(0.2 0.02 250)" },
      "brand.ink": { light: "#111" },
    },
  });
  assert.deepEqual(names(calls), [
    "getPublicationSnapshot",
    "getDocument",
    "createDesignDraft",
    "getDocument",
    "getPublishedDocument",
    "getRevision",
    "saveRevision",
  ]);
  // The service gets exactly the mode, never the colours.
  assert.deepEqual(calls[2][1].input, { sourcePublicationId: PUBLICATION });
  const save = calls[6][1];
  assert.equal(save.documentId, DRAFT);
  assert.equal(save.ifMatch, ETAG);
  assert.equal(save.input.expectedRevisionId, HEAD);
  assert.equal(save.input.schemaVersion, assetKind("theme").schemaVersion);
  assert.match(save.input.summary, /brand\.accent, slide\.background \(dark\)/);
  const saved = parse(save.input.yaml);
  assert.equal(saved.brand.accent, "#FF6600");
  assert.deepEqual(saved.slide.surface, { dark: "oklch(0.2 0.02 250)" });
  // The same value as stored (#111 is #111111) writes nothing for that role.
  assert.deepEqual(saved.brand.ink, { light: "#111111", dark: "#EEEEEE" });
  assert.equal(saved.artwork.wave.image, WAVE);
  // Comments stay as written.
  assert.ok(
    save.input.yaml.startsWith("# The harbour theme: keep this comment."),
  );
  assert.match(save.input.yaml, /# the harbour blue/);
  assert.deepEqual(answer.changed, [
    { role: "brand.accent", scheme: "both", was: "#0F62FE", now: "#FF6600" },
    {
      role: "slide.background",
      scheme: "dark",
      was: null,
      now: "oklch(0.2 0.02 250)",
    },
  ]);
  assert.equal(answer.documentId, DRAFT);
  assert.equal(answer.basePublicationId, PUBLICATION);
  assert.equal(answer.revision.id, NEW_REVISION);
  assert.equal("yaml" in answer.revision, false);
  assert.equal(answer.revisionId, NEW_REVISION);
  assert.equal(answer.diagnosticCount, 0);
});

test("DG-608 C8: a new theme takes colours without expectedRevision; every value already set writes nothing", async () => {
  const { tool, calls } = await colourFacade({ draft: { lineage: null } });
  const answer = await run(tool, {
    verb: "draft",
    newTheme: { name: "harbour", label: "Harbour" },
    colours: { "brand.accent": { light: "#0f62fe", dark: "#0F62FE" } },
  });
  assert.deepEqual(names(calls), [
    "createDesignDraft",
    "getDocument",
    "getRevision",
  ]);
  assert.deepEqual(answer.changed, []);
  assert.equal(answer.revision, null);
  assert.equal(answer.revisionId, HEAD);
});

test("DG-608 C8: a draft already open needs its head as expectedRevision", async () => {
  const missing = await colourFacade({ existing: true });
  const refused = await refusalOf(missing.tool, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    colours: { "brand.accent": { light: "#FF6600" } },
  });
  assert.equal(refused.name, "ToolArgumentError");
  assert.match(refused.issues[0], /^expectedRevision:/);
  assert.equal(names(missing.calls).includes("saveRevision"), false);
  assert.equal(names(missing.calls).includes("getRevision"), false);

  const stale = await colourFacade({ existing: true });
  const conflict = await refusalOf(stale.tool, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    expectedRevision: NEW_REVISION,
    colours: { "brand.accent": { light: "#FF6600" } },
  });
  assert.deepEqual([conflict.name, conflict.code], ["StoreError", "conflict"]);
  assert.equal(names(stale.calls).includes("saveRevision"), false);
  assert.equal(
    stale.tool.mapErrorFor({ verb: "draft" })(conflict).code,
    "conflict",
  );

  const current = await colourFacade({ existing: true });
  const answer = await run(current.tool, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    expectedRevision: HEAD,
    colours: { "brand.accent": { light: "#FF6600" } },
  });
  assert.equal(answer.revision.id, NEW_REVISION);
  assert.equal(names(current.calls).at(-1), "saveRevision");
});

test("DG-608 C8: colours are checked before anything is read or written", async () => {
  const cases = [
    [
      "an unknown role names the nearest roles",
      {
        sourcePublicationId: PUBLICATION,
        colours: { "brand.acent": { light: "#FFFFFF" } },
      },
      /^colours: "brand\.acent" is no colour role of a theme; nearest: brand\.accent/,
    ],
    [
      "a value that is no colour",
      {
        sourcePublicationId: PUBLICATION,
        colours: { "brand.accent": { light: "blue" } },
      },
      /^colours\.brand\.accent\.light: "blue" is no colour/,
    ],
    [
      "a role with no colour of its own",
      {
        sourcePublicationId: PUBLICATION,
        colours: { "document.page": { light: "#FFFFFF" } },
      },
      /^colours\.document\.page: document\.page has no colour of its own/,
    ],
    [
      "the same role twice",
      {
        sourcePublicationId: PUBLICATION,
        colours: {
          "slide.surface": { light: "#FFFFFF" },
          "slide.background": { dark: "#000000" },
        },
      },
      /^colours\.slide\.background: slide\.background is the role slide\.surface already names/,
    ],
    [
      "a key other than light and dark",
      {
        sourcePublicationId: PUBLICATION,
        colours: { "brand.accent": { both: "#FFFFFF" } },
      },
      /^colours\.brand\.accent: light, dark or the two of them, nothing else/,
    ],
    [
      "a package",
      {
        packageId: PUBLISHED,
        colours: { "brand.accent": { light: "#FFFFFF" } },
      },
      /^sourcePublicationId: .*never with packageId/,
    ],
    [
      "a package draft",
      {
        newStoryDesign: { name: "a", label: "A" },
        packageDraftId: DRAFT,
        colours: { "brand.accent": { light: "#FFFFFF" } },
      },
      /^sourcePublicationId: .*never with packageDraftId, newStoryDesign/,
    ],
    [
      "a new package",
      {
        newPackage: { name: "a", label: "A" },
        colours: { "brand.accent": { light: "#FFFFFF" } },
      },
      /^sourcePublicationId: .*never with newPackage/,
    ],
    [
      "a new document design",
      {
        newDocumentDesign: { name: "a", label: "A" },
        colours: { "brand.accent": { light: "#FFFFFF" } },
      },
      /^sourcePublicationId: .*never with newDocumentDesign/,
    ],
    [
      "expectedRevision without colours",
      { sourcePublicationId: PUBLICATION, expectedRevision: HEAD },
      /^expectedRevision: only with colours/,
    ],
    [
      "expectedRevision with a new theme",
      {
        newTheme: { name: "harbour", label: "Harbour" },
        expectedRevision: HEAD,
        colours: { "brand.accent": { light: "#FFFFFF" } },
      },
      /^expectedRevision: a new theme has no revision yet/,
    ],
  ];
  for (const [label, args, issue] of cases) {
    const { tool, calls } = await colourFacade();
    const refused = await refusalOf(tool, { verb: "draft", ...args });
    assert.equal(refused.name, "ToolArgumentError", label);
    assert.match(refused.issues[0], issue, label);
    assert.deepEqual(names(calls), [], label);
  }
});

// 6a F2: once the call opened a new draft, "nothing was written" would be false: the refusal
// names the draft that stays and its head, the one expectedRevision the next call needs.
test("DG-608 C8: a new draft whose text cannot take the colours is named, not called unwritten", async () => {
  const args = {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    colours: { "brand.accent": { light: "#FF6600" } },
  };
  for (const [label, text, why] of [
    [
      "unparsable",
      "theme: harbour\nbrand: [\n",
      /^colours: brand\.accent cannot be set in this draft's text/,
    ],
    ["unreadable", null, /^colours: the new draft's text could not be read/],
  ]) {
    const { tool, calls } = await colourFacade({ text });
    const refused = await refusalOf(tool, args);
    assert.equal(refused.name, "ToolArgumentError", label);
    assert.match(refused.issues[0], why, label);
    assert.match(
      refused.issues[0],
      new RegExp(
        `Your new draft ${DRAFT} stays open at revision ${HEAD}; call draft again with expectedRevision ${HEAD}\\.$`,
      ),
      label,
    );
    assert.doesNotMatch(refused.issues[0], /[Nn]othing was written/, label);
    assert.equal(names(calls).includes("createDesignDraft"), true, label);
    assert.equal(names(calls).includes("saveRevision"), false, label);
  }
  // The same text in a draft already open writes nothing and says so.
  const open = await colourFacade({
    existing: true,
    text: "theme: harbour\nbrand: [\n",
  });
  const refused = await refusalOf(open.tool, {
    ...args,
    expectedRevision: HEAD,
  });
  assert.match(refused.issues[0], /Nothing was written\.$/);
});

// 6a N1: the kind check reads the publication before the create's permission rule, so a person
// who may not draft and names a story design's publication learns its kind (invalid-request), not
// not-found. It says no more than the publication's own read already did: getPublicationSnapshot
// and getDocument ran as that person and answered.
test("DG-608 C8: a publication of another kind is refused before a draft opens", async () => {
  const { tool, calls } = await colourFacade({ sourceKind: "story-template" });
  const refused = await refusalOf(tool, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    colours: { "brand.accent": { light: "#FFFFFF" } },
  });
  assert.equal(refused.name, "ToolArgumentError");
  assert.match(
    refused.issues[0],
    /^sourcePublicationId: colours change a theme; this publication is a story-template/,
  );
  assert.deepEqual(names(calls), ["getPublicationSnapshot", "getDocument"]);
});

test("DG-608 C8: anyone who may not draft is not-found and nothing is written", async () => {
  const { tool, calls } = await colourFacade({
    createError: new StoreError("not-found"),
  });
  const refused = await refusalOf(tool, {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    colours: { "brand.accent": { light: "#FFFFFF" } },
  });
  assert.deepEqual([refused.name, refused.code], ["StoreError", "not-found"]);
  assert.equal(names(calls).includes("saveRevision"), false);
});

// 6a F1: "approved" here is a draft whose head is what its design publishes now. An approval
// through the merged or package-plan path publishes a new appended revision, and an older
// submitted revision can be approved while the head moved on: neither is detected (known gaps,
// DG-608 log), so the verb text promises only the first.
// 6a N3: through the real create, a trashed member draft of a theme in a package is refused
// first by createDesignDraft (template-version-refused); this fake answers the draft, so the
// trashed case reaches colourDraft's not-found.
test("DG-608 K3: approved or archived is conflict, trashed not-found, an open proposal's draft still takes colours", async () => {
  const colours = { "brand.accent": { light: "#FF6600" } };
  const args = {
    verb: "draft",
    sourcePublicationId: PUBLICATION,
    expectedRevision: HEAD,
    colours,
  };
  const states = [
    ["approved", { draft: { publishedAs: PUBLISHED } }, "conflict"],
    ["archived", { liveRevision: HEAD }, "conflict"],
    [
      "trashed",
      { draft: { deletedAt: "2026-12-20T10:00:00.000Z" } },
      "not-found",
    ],
  ];
  for (const [label, options, code] of states) {
    const { tool, calls } = await colourFacade({ existing: true, ...options });
    const refused = await refusalOf(tool, args);
    assert.deepEqual([refused.name, refused.code], ["StoreError", code], label);
    // The refusal comes before any splice: the draft's text is never read.
    assert.equal(names(calls).includes("getRevision"), false, label);
    assert.equal(names(calls).includes("saveRevision"), false, label);
    assert.equal(
      tool.mapErrorFor({ verb: "draft" })(refused).code,
      code,
      label,
    );
  }
  // An open proposal pins the revision it submitted (SUBMITTED, not yet what the design
  // publishes): the draft keeps moving.
  const open = await colourFacade({ existing: true });
  const answer = await run(open.tool, args);
  assert.equal(answer.revision.id, NEW_REVISION);
  assert.equal(names(open.calls).at(-1), "saveRevision");
});

test("DG-608 C8: the colour roles are the theme's stored colour roles and the editor's names", async () => {
  const { THEME_COLOUR_ROLES, nearestRoles, applyColours, colourEdits } =
    await colourModule();
  for (const role of [
    "brand.accent",
    "slide.surface",
    "slide.background",
    "document.heading-2",
    "diagram.zone-sources",
    "illustration.ink-mark",
  ])
    assert.ok(THEME_COLOUR_ROLES.includes(role), role);
  assert.equal(THEME_COLOUR_ROLES.includes("diagram.technical"), false);
  assert.equal(THEME_COLOUR_ROLES.includes("fonts.display"), false);
  assert.equal(nearestRoles("brand.acent").length, 3);
  assert.equal(nearestRoles("brand.acent")[0], "brand.accent");
  // Light and dark both differing: "both" reads no single was, and sets both entries of the pair.
  const checked = colourEdits({
    "brand.ink": { light: "#222222", dark: "#222222" },
  });
  assert.equal(checked.ok, true);
  const applied = applyColours(COLOUR_TEXT, checked.edits);
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.changed, [
    { role: "brand.ink", scheme: "both", was: null, now: "#222222" },
  ]);
  assert.deepEqual(parse(applied.text).brand.ink, {
    light: "#222222",
    dark: "#222222",
  });
});

test("DG-608 C8: the draft verb's schema takes colours and expectedRevision", async () => {
  const { tool } = await facadeOf();
  const schema = tool.inputSchema;
  assert.equal(schema.properties.colours.type, "object");
  assert.deepEqual(
    Object.keys(schema.properties.colours.additionalProperties.properties),
    ["light", "dark"],
  );
  assert.equal(
    schema.properties.colours.additionalProperties.additionalProperties,
    false,
  );
  assert.ok(schema.properties.expectedRevision);
  const { validate } = compileInput(schema);
  assert.equal(
    validate({
      verb: "draft",
      sourcePublicationId: PUBLICATION,
      colours: { "brand.accent": { light: "#0F62FE" } },
    }),
    true,
  );
  assert.equal(
    validate({
      verb: "draft",
      sourcePublicationId: PUBLICATION,
      colours: { "brand.accent": { light: "#0F62FE", ink: "#000000" } },
    }),
    false,
  );
});

test("DG-608 C8: the saved text equals the editor's splice for the same edit", async () => {
  const { applyColours, colourEdits } = await colourModule();
  const { editThemeRole } = await import("../../src/design/theme-edit.mjs");
  const cases = [
    ["brand.accent", { light: "#FF6600", dark: "#FF6600" }, "both", "#FF6600"],
    ["slide.background", { dark: "#101010" }, "dark", "#101010"],
    ["brand.ink", { light: "#222222" }, "light", "#222222"],
  ];
  for (const [role, entry, scheme, value] of cases) {
    const checked = colourEdits({ [role]: entry });
    const applied = applyColours(COLOUR_TEXT, checked.edits);
    const editor = editThemeRole(COLOUR_TEXT, COLOUR_TEXT, role, scheme, value);
    assert.equal(editor.ok, true, role);
    assert.equal(applied.text, editor.text, role);
  }
});

// DG-610: the off-brand list of the service's answer is not in any part yet (the assistants' slice
// adds it to part usage), so no answer of this tool grows with what is off brand.
test("parts overview and usage leave the off-brand list out, and every part answers as without it", async () => {
  const { DESIGN_SYSTEM_PARTS } = await facadeModule();
  const plain = await adapters().personal.designSystem({ system: PUBLISHED });
  const offBrand = {
    total: 1,
    complete: true,
    assets: [{ id: DIAGRAM, kind: "diagram", title: "Off-brand plan" }],
  };
  const usage = { ...plain.usage, total: 1 };
  const before = { ...plain, usage },
    answer = { ...plain, usage: { ...usage, offBrand } };
  const sent = structuredClone(answer);
  const read = async (designSystem, part) => {
    const { tool } = await facadeOf({ answers: { designSystem } });
    return run(tool, { verb: "read", documentId: PUBLISHED, part });
  };
  for (const part of DESIGN_SYSTEM_PARTS) {
    const result = await read(answer, part);
    assert.deepEqual(result, await read(before, part), part);
    assert.doesNotMatch(JSON.stringify(result), /offBrand|Off-brand/, part);
  }
  for (const part of ["overview", "usage"])
    assert.deepEqual((await read(answer, part)).usage, usage, part);
  assert.deepEqual(answer, sent, "the service's own object is not changed");
  // A system that was not counted stays so.
  assert.equal((await read({ ...plain, usage: null }, "usage")).usage, null);
});
