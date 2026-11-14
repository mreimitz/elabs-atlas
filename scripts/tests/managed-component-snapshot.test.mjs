/**
 * Managed documents resolve their `ref: ws/components/...` links from the server's render
 * snapshot: the guard keeps the components, the client reads the snapshot, and the file map the
 * compiler asks for is keyed by workspace path.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { HASH, renderSnapshot } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const guards = await load("src/managed/guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");
const { snapshotComponentFiles } = await load("src/managed/component-files.ts");

const component = {
  reference: "ws/components/acme-cloud-tenant",
  snapshotId: `snapshot:${uuid(5).replaceAll("-", "")}`,
  yaml: "kind: architecture\n",
  schemaVersion: "1",
  contentHash: HASH,
};

test("the render snapshot guard keeps the component texts", () => {
  const parsed = guards.parseRenderSnapshot(
    renderSnapshot(undefined, { components: [component] }),
  );
  assert.deepEqual(
    parsed.components.map((c) => [c.reference, c.yaml]),
    [[component.reference, component.yaml]],
  );
});

test("DG-110: the guard keeps an optional component source and tolerates its absence", () => {
  const source = {
    documentId: uuid(6),
    revisionId: uuid(7),
    publicationId: uuid(8),
  };
  const parsed = guards.parseRenderSnapshot(
    renderSnapshot(undefined, {
      components: [
        { ...component, source },
        {
          ...component,
          reference: "ws/components/direct",
          source: { ...source, publicationId: null },
        },
        { ...component, reference: "ws/components/unreadable" },
      ],
    }),
  );
  assert.deepEqual(parsed.components[0].source, source);
  assert.equal(parsed.components[1].source.publicationId, null);
  assert.equal("source" in parsed.components[2], false);
  for (const bad of [
    { ...source, extra: true },
    { documentId: source.documentId, revisionId: source.revisionId },
    { ...source, revisionId: "not-a-uuid" },
    null,
  ])
    assert.throws(() =>
      guards.parseRenderSnapshot(
        renderSnapshot(undefined, {
          components: [{ ...component, source: bad }],
        }),
      ),
    );
});

test("DG-110: the client sends added dependency pins only when present", async () => {
  const documentId = uuid(1);
  const bodies = [];
  const revision = {
    id: uuid(2),
    documentId,
    parentRevisionId: null,
    restoredFromRevisionId: null,
    actorId: uuid(3),
    createdAt: "2026-10-10T10:00:00Z",
    summary: "",
    yaml: "kind: architecture\n",
    contentHash: HASH,
    schemaVersion: "1",
    valid: true,
    diagnostics: [],
    lineage: null,
    reviewBasePublicationId: null,
  };
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: "t".repeat(40) }),
    [`POST /api/v1/documents/${documentId}/revisions`]: (request) => {
      bodies.push(request.body);
      return respond(201, revision, { etag: '"e2"' });
    },
  });
  const client = createManagedClient(fetcher);
  const input = {
    expectedRevisionId: uuid(2),
    yaml: "kind: architecture\n",
    schemaVersion: "1",
    summary: "",
  };
  const added = {
    kind: "diagram",
    reference: "ws/components/new",
    source: { type: "publication", publicationId: uuid(9) },
  };
  await client.saveRevision(documentId, input, '"e1"');
  await client.saveRevision(
    documentId,
    { ...input, addedDependencySelections: [added] },
    '"e1"',
  );
  const sent = bodies.map((b) => (typeof b === "string" ? JSON.parse(b) : b));
  assert.equal("addedDependencySelections" in sent[0], false);
  assert.equal("dependencySelections" in sent[0], false);
  assert.deepEqual(sent[1].addedDependencySelections, [added]);
});

test("component files are keyed by the workspace path the compiler asks for", () => {
  const files = snapshotComponentFiles({ components: [component] });
  assert.deepEqual(files.get("components/acme-cloud-tenant.yaml"), {
    text: component.yaml,
    mtime: 0,
  });
  assert.equal(snapshotComponentFiles(null).size, 0);
});

test("the client reads a revision snapshot", async () => {
  const documentId = uuid(1);
  const revisionId = uuid(2);
  const { fetcher } = scriptedFetch({
    [`GET /api/v1/documents/${documentId}/revisions/${revisionId}/snapshot`]:
      () =>
        respond(200, renderSnapshot(undefined, { components: [component] })),
  });
  const snapshot = await createManagedClient(fetcher).getRevisionSnapshot(
    documentId,
    revisionId,
  );
  assert.equal(snapshot.components.length, 1);
});

const { snapshotCatalog } = await load("src/managed/component-files.ts");
const frozenEntry = {
  name: "generic/protocols/web/https",
  vendor: "generic",
  slug: "https",
  label: "Pinned HTTPS",
  icon: "lucide/lock",
  description: "Historical description",
  tags: ["protocol"],
  aliases: [],
  curated: false,
};
const frozenCatalog = {
  reference: "catalog/generic/protocols/web/https",
  requestedReferences: ["catalog/generic/https"],
  catalogEntry: frozenEntry,
  metadataHash: HASH,
  adapterVersion: "atlas-catalog-v1",
  iconIndexHash: HASH,
};

test("managed snapshot retains frozen catalog metadata and requested aliases", () => {
  const parsed = guards.parseRenderSnapshot(
    renderSnapshot(undefined, { catalog: [frozenCatalog] }),
  );
  assert.deepEqual(parsed.catalog[0].catalogEntry, frozenEntry);
  const catalog = snapshotCatalog(parsed);
  assert.equal(
    catalog.get("generic/protocols/web/https").label,
    "Pinned HTTPS",
  );
  assert.equal(
    catalog.get("generic/https").description,
    "Historical description",
  );
  assert.equal(
    snapshotCatalog(null).size,
    0,
    "missing snapshots never consult mutable catalog",
  );
  assert.equal(catalog.has("generic/protocols/file-transfer/ftp"), false);
});

test("protocol compilation uses the revision catalog even when live identity differs", async () => {
  const { checkText } = await load("src/spec/check-text.ts");
  const yaml =
    'diagram: "1"\nnodes: [{ id: a }, { id: b }]\nflows:\n  - a -> b: { protocolRef: catalog/generic/https }\n';
  const result = checkText(yaml, new Set(["lucide/lock"]), {
    catalog: snapshotCatalog({ catalog: [frozenCatalog] }),
    files: new Map(),
  });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.equal(result.ast.flows[0].protocol, "Pinned HTTPS");
  assert.equal(
    result.ast.flows[0].protocolCatalog.description,
    "Historical description",
  );
  const missing = checkText(yaml, new Set(), {
    catalog: snapshotCatalog(null),
    files: new Map(),
  });
  assert.equal(missing.ok, false);
  assert.ok(missing.issues.some((issue) => issue.code === "ref-missing"));
});
