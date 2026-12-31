import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createContentCompatibility } from "../../../server/managed/content-compatibility.mjs";
import { inventoryCharts } from "../../../server/managed/chart-conversion.mjs";
import { createContentServices } from "../../../server/managed/content-services.mjs";
import {
  StoreError,
  storeError,
} from "../../../server/managed/store-errors.mjs";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";
import { buildManagedEngine } from "../../build-managed-engine.mjs";
import { fixture, NOW } from "../managed-policy-fixtures.mjs";
import { sampleDesignFile } from "./presentation-brand.mjs";

/**
 * DG-557: the content services over the policy fixture, with a published
 * template in Public/Templates that places charts of its own, and a store in
 * memory that takes a refused transaction back.
 */
export const sha = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
export const place = (id) => `::chart-asset{ref="ws/${id}"}`;
export const chartText = (n) =>
  `${CHART_STARTERS["chart-only"].trimEnd()}\n# State ${n}\n`;
const AT = "2026-12-31T00:00:00.000Z";
/** A whole template text of each kind that places these charts. */
export const TEMPLATE = {
  doc: (ids) =>
    `# {{title}} {#h-000000000001}\n\n${ids.map(place).join("\n\n")}\n`,
  story: (ids) =>
    `---\nkind: customer-pitch\ntemplate: corporate\ntitle: "{{title}}"\ncustomer: Example\nstory:\n  scenes:\n    - type: slide\n      id: s-open\n  routes:\n    - { title: Main, id: rt-main, default: true, stops: [s-open] }\n---\n\n--- {#s-open}\n# Opening\n\n${ids.map(place).join("\n\n")}\n`,
  whiteboard: (ids) =>
    `title: "{{title}}"\nwhiteboard: 1\nobjects:\n${ids
      .map(
        (id, i) =>
          `  - { id: p${i}, type: placement, asset: ${id}, resolution: live, box: { x: ${i * 400}, y: 0, w: 300, h: 200 } }\n`,
      )
      .join("")}`,
};
/** The engine a story is compiled with, built from this tree's own source. */
export async function templateEngine() {
  const work = await mkdtemp(join(tmpdir(), "atlas-from-template-"));
  await buildManagedEngine({ outDir: work });
  const engine = await import(
    pathToFileURL(join(work, "content-engine.mjs")).href
  );
  return {
    engine,
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    design: await readFile(sampleDesignFile(), "utf8"),
    close: () => rm(work, { recursive: true, force: true }),
  };
}
const present = (row) =>
  Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  );
const bytesOf = (revision) => Buffer.from(revision.sourceBytes).toString();

/**
 * `kind` of the template, `charts` how many it owns. alice reads the team
 * folder, bob may add to it; everyone reads Public, and the administrator owns it.
 */
export function templateWorld(
  { engine, contentCompatibility, design },
  { kind = "doc", charts = 2, text, folder = "templates" } = {},
) {
  const { facts: raw, actors: rawActors } = fixture();
  raw.folders.templates = {
    ...structuredClone(raw.folders["public-diagrams"]),
    id: "templates",
    slot: "public-templates",
  };
  raw.grants.templates = structuredClone(raw.grants["public-diagrams"]);
  /** The Media of every document: `{ documentId, assetId, name }`. */
  const media = [];
  const names = new Set(["T"]);
  for (const group of ["subjects", "folders", "documents", "revisions"])
    for (const key of Object.keys(raw[group])) names.add(key);
  for (const group of ["publications", "proposals", "assets"])
    for (const key of Object.keys(raw[group])) names.add(key);
  names.delete("public");
  const ids = new Map([...names].map((name) => [name, randomUUID()]));
  const publicId = randomUUID();
  const id = (name) => (name === "public" ? publicId : (ids.get(name) ?? name));
  const WORDS = new Set([
    "visibility",
    "kind",
    "status",
    "slot",
    "role",
    "accessMode",
  ]);
  const named = (value, key) => {
    if (typeof value === "string") return WORDS.has(key) ? value : id(value);
    if (Array.isArray(value)) return value.map((item) => named(item));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [id(k), named(v, k)]),
      );
    return value;
  };
  const { facts, actors } = named({ facts: raw, actors: rawActors });
  facts.administrator = null;
  facts.limits.maxClosureBytes = 10_000_000;
  facts.limits.maxClosureNodes = 1000;
  facts.assetGrants = {};
  const revisionRow = (documentId, yaml, more = {}) => ({
    id: randomUUID(),
    tenantId: id("T"),
    documentId,
    actorId: id("dana"),
    yaml,
    sourceBytes: Buffer.from(yaml),
    contentHash: sha(yaml),
    byteLength: Buffer.byteLength(yaml),
    valid: true,
    closureComplete: true,
    createdAt: AT,
    summary: "",
    schemaVersion: "1",
    rendererVersion: "fixture",
    diagnostics: [],
    dependencies: [],
    assetIds: [],
    manifestVersion: more.manifest?.version ?? 1,
    catalogSnapshots: more.manifest?.catalogSnapshots ?? [],
    registrationSnapshot: more.manifest?.registrationSnapshot ?? null,
    parentRevisionId: null,
    restoredFromRevisionId: null,
    lineage: null,
    reviewBasePublicationId: null,
    ...more,
  });
  /** Publishes `revision` as the current state of its document. */
  const publish = (revision) => {
    const document = facts.documents[revision.documentId],
      proposalId = randomUUID(),
      publicationId = randomUUID();
    facts.revisions[revision.id] = revision;
    for (const assetId of revision.assetIds)
      facts.assets[assetId].owners.push({
        documentId: document.id,
        revisionId: revision.id,
      });
    facts.proposals[proposalId] = {
      id: proposalId,
      tenantId: id("T"),
      targetDocumentId: document.id,
      submittedDocumentId: document.id,
      submittedRevisionId: revision.id,
      authorId: id("dana"),
      status: "approved",
      expectedPublicationId: document.publicationId,
    };
    revision.reviewBasePublicationId = document.publicationId;
    facts.publications[publicationId] = {
      id: publicationId,
      tenantId: id("T"),
      documentId: document.id,
      revisionDocumentId: document.id,
      revisionId: revision.id,
      proposalId,
      authorId: id("dana"),
      displayMetadata: {
        status: "recorded",
        kind: document.kind,
        title: document.title,
        summary: "",
      },
    };
    document.headRevisionId = revision.id;
    document.publicationId = publicationId;
    return publicationId;
  };
  const documentRow = (documentId, more) => ({
    id: documentId,
    tenantId: id("T"),
    folderId: id(folder),
    ownerId: id("dana"),
    authorId: id("dana"),
    publicationId: null,
    lineage: null,
    publishedAs: null,
    catalogSource: null,
    parentDocumentId: null,
    visibility: "shared",
    deletedAt: null,
    version: "1",
    createdAt: AT,
    updatedAt: AT,
    ...more,
  });
  const templateId = randomUUID();
  const own = Array.from({ length: charts }, () => randomUUID()).sort();
  for (const [i, chartId] of own.entries()) {
    facts.documents[chartId] = documentRow(chartId, {
      kind: "chart",
      title: `Chart ${i + 1}`,
      parentDocumentId: templateId,
    });
    publish(revisionRow(chartId, chartText(i)));
  }
  const pinOf = (chartId) => {
    const p = facts.publications[facts.documents[chartId].publicationId];
    return {
      kind: "chart",
      reference: `ws/${chartId}`,
      documentId: chartId,
      revisionId: p.revisionId,
      contentHash: facts.revisions[p.revisionId].contentHash,
      hashMeaning: "yaml-bytes",
      authority: {
        type: "publication",
        publicationId: p.id,
        targetDocumentId: chartId,
      },
    };
  };
  const templateText = text ? text(own) : TEMPLATE[kind](own);
  facts.documents[templateId] = documentRow(templateId, {
    kind,
    title: "Monthly report",
  });
  const republish = (yaml = templateText, more = {}) =>
    publish(
      revisionRow(templateId, yaml, {
        dependencies: kind === "whiteboard" ? [] : own.map(pinOf),
        ...more,
      }),
    );
  republish();

  const people = Object.fromEntries(
    ["alice", "bob", "dana"].map((name) => [
      name,
      { ...actors[id(name)], sessionId: randomUUID() },
    ]),
  );
  /** The chart blocks each version pins, and what the conversion recorded for the template. */
  const blocksOf = new Map();
  let records = [];
  /** What was written, in order; a transaction taken back takes its own along. */
  const stored = [];
  const receipts = new Map();
  const calls = { locks: [], transactions: 0 };
  /** The tables of the document `key` and of its charts, in the Trash or not. */
  const tablesOf = (key) =>
    Object.values(facts.documents).filter(
      (d) =>
        d.kind === "table" &&
        (d.parentDocumentId === key ||
          facts.documents[d.parentDocumentId]?.parentDocumentId === key),
    );
  const hooks = {
    /** As the store: a live table of the chart `key`, or of a chart that belongs to it. */
    chartTable: async (key) =>
      tablesOf(key).some(
        (table) =>
          table.deletedAt == null &&
          facts.documents[table.parentDocumentId].kind === "chart",
      ),
    beforeWrite: () => {},
    /** Who owns the Public area: an administrator does, and nobody else. */
    administrator: null,
  };
  const undoing = async (work) => {
    const before = stored.length,
      documents = { ...facts.documents },
      revisions = { ...facts.revisions },
      kept = new Map(receipts);
    try {
      return await work();
    } catch (error) {
      stored.length = before;
      facts.documents = documents;
      facts.revisions = revisions;
      receipts.clear();
      for (const [key, value] of kept) receipts.set(key, value);
      throw error;
    }
  };
  const documentOf = async (key) => {
    if (!facts.documents[key]) throw new StoreError("not-found");
    return facts.documents[key];
  };
  const tx = {
    policyEpoch: 9,
    canWrite: () => true,
    write() {},
    query: async () => ({ rows: [{ locked: true }], rowCount: 1 }),
    attempt: undoing,
    checkDeferredConstraints: async () => {},
    audit: { append: async () => {} },
    idempotency: {
      lockOnly: async () => {},
      getBounded: async ({ key }) => ({
        record: receipts.get(key) ?? null,
        metadataBytes: 0,
      }),
      putBounded: async ({ key, fingerprint, result }) => {
        receipts.set(key, { fingerprint, result });
        stored.push({ receipt: key });
        return { metadataBytes: 0 };
      },
    },
    overrideBases: { list: async () => [] },
    comments: { chartAnchorThreads: async () => [] },
    assetUploads: {
      listUsable: async () => [],
      linkedInDocument: async () => [],
      filedInMedia: async () => [],
      byteLengths: async () => ({}),
    },
    sessions: {
      getValid: async ({ id: session }) => ({
        id: session,
        subjectId: Object.values(people).find((p) => p.sessionId === session)
          .id,
      }),
    },
    readModels: {
      subjects: { get: async ({ id: key }) => facts.subjects[key] },
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0, headers: 0 }),
        subjects: { get: async ({ id: key }) => facts.subjects[key] },
        folders: {
          areaSlots: async ({ id: folderId }) =>
            folderId === id("templates")
              ? ["public-templates", "public-root"]
              : [],
        },
        catalogs: { readRegistrationSlots: async () => ({ slots: [] }) },
        documents: {
          getProjectionRecord: async ({ id: key }) => facts.documents[key],
        },
      }),
    },
    documents: {
      get: documentOf,
      publishedAsBase: async () => null,
      hasChartTable: (key) => hooks.chartTable(key),
      ownedTables: async (key) =>
        tablesOf(key).filter(
          (d) => d.parentDocumentId === key && d.deletedAt == null,
        ),
      ownedTableIds: async (key) =>
        tablesOf(key)
          .map((d) => d.id)
          .sort(),
      ownedChartIds: async (parent) =>
        Object.values(facts.documents)
          .filter((d) => d.parentDocumentId === parent && d.kind === "chart")
          .map((d) => d.id)
          .sort(),
      lockIds: async (list) => void calls.locks.push([...list]),
      lockMany: async (list) => void calls.locks.push([...list]),
      // As the store does: the parent and its first version are there before
      // its dependencies are asked for.
      createWithRevision: async ({ revision: added, ...made }) => {
        const key = made.id ?? randomUUID(),
          yaml = bytesOf(added),
          row = revisionRow(key, yaml, {
            ...present({ ...added, dependencies: undefined }),
            createdAt: AT,
          });
        if (made.parentDocumentId && !facts.documents[made.parentDocumentId])
          throw new StoreError("store-unavailable");
        facts.revisions[row.id] = row;
        facts.documents[key] = documentRow(key, {
          ...present(made),
          headRevisionId: row.id,
          authorId: made.ownerId,
        });
        for (const assetId of added.assetIds ?? [])
          facts.assets[assetId].owners.push({
            documentId: key,
            revisionId: row.id,
          });
        const entry = { document: key, kind: made.kind, yaml, made, added };
        stored.push(entry);
        const dependencies =
          typeof added.dependencies === "function"
            ? await added.dependencies()
            : (added.dependencies ?? []);
        entry.dependencies = dependencies;
        row.dependencies = dependencies.map((pin) => ({
          ...pin,
          hashMeaning: "yaml-bytes",
        }));
        return facts.documents[key];
      },
    },
    assets: { get: async (key) => facts.assets[key] },
    documentMedia: {
      items: async (documentId) =>
        media
          .filter((item) => item.documentId === documentId)
          .map((item) => ({ ...item, folderId: null })),
      file: async (item) => {
        media.push(item);
        return item;
      },
    },
    revisions: { get: async (key) => facts.revisions[key] },
    publications: { get: async (key) => facts.publications[key] },
    // The tests' own story design, published where everyone here may read it.
    presentationTemplates: {
      publications: async () => [
        {
          publicationId: id("p8"),
          documentId: id("shared"),
          revisionId: "story design",
          createdAt: AT,
        },
      ],
      revisionText: async () => ({ text: design }),
    },
    designRecords: {
      packagePublications: async () => [],
      publishedDocumentDesignTexts: async () => [],
    },
    documentBlocks: {
      pinned: async (_documentId, revisionId) => blocksOf.get(revisionId) ?? [],
      heads: async () => [],
    },
    chartConversions: {
      list: async (documentId) => (documentId === templateId ? records : []),
    },
  };
  const reading = { ...tx, canWrite: () => false };
  const mapped = async (work) => {
    try {
      return await work();
    } catch (error) {
      throw storeError(error, "callback");
    }
  };
  const store = {
    read: (fn) => mapped(() => fn(reading)),
    transaction: async (fn) => {
      await hooks.beforeWrite();
      calls.transactions++;
      return mapped(() => undoing(() => fn(tx)));
    },
  };
  const services = createContentServices({
    store,
    tenantId: id("T"),
    contentCompatibility,
    loadEngine: () => engine,
    clock: () => NOW,
    factsLoader: {
      load: async (_tx, { actor, resource }) => {
        const known = {
          document: facts.documents,
          revision: facts.revisions,
          publication: facts.publications,
        };
        if (known[resource?.kind] && !known[resource.kind][resource.id])
          throw new StoreError("not-found");
        return {
          ...structuredClone(facts),
          administrator:
            hooks.administrator === actor.id
              ? {
                  administrator: true,
                  complete: true,
                  tenantId: actor.tenantId,
                  subjectId: actor.id,
                  objectId: actor.objectId,
                  identityVersion: actor.identityVersion,
                  source: "fixture",
                  verifiedAt: NOW - 1,
                  expiresAt: NOW + 1,
                }
              : null,
          readRemaining: {},
        };
      },
    },
  });
  return {
    id,
    facts,
    people,
    services,
    templateId,
    own,
    templateText,
    stored,
    calls,
    hooks,
    media,
    republish,
    /** Publishes `yaml`, which holds its charts in its own text and in `blocks`. */
    publishOld(yaml, blocks = []) {
      const publicationId = republish(yaml, { dependencies: [] });
      blocksOf.set(facts.publications[publicationId].revisionId, blocks);
    },
    /**
     * What the conversion leaves of a template published by `publishOld`: a
     * record for each of its charts, charts of its own that nobody published
     * yet, and a draft that places them. The publication stays as it was.
     */
    convertTemplate() {
      const published =
        facts.revisions[
          facts.publications[facts.documents[templateId].publicationId]
            .revisionId
        ];
      records = inventoryCharts({
        kind,
        text: published.yaml,
        blocks: blocksOf.get(published.id) ?? [],
      }).charts.map(({ source, block }) => ({
        chartId: randomUUID(),
        sourceHash: source.hash,
        occurrence: source.occurrence,
        blockId: block?.id ?? null,
      }));
      for (const chartId of own) facts.documents[chartId].publicationId = null;
      const draft = revisionRow(templateId, templateText);
      facts.revisions[draft.id] = draft;
      facts.documents[templateId].headRevisionId = draft.id;
    },
    /** Publishes the converted draft with the template's own charts, as an approval does. */
    publishConverted() {
      for (const chartId of own)
        publish(facts.revisions[facts.documents[chartId].headRevisionId]);
      republish();
    },
    /** Gives `parent` a data table of its own, in the Trash when `trashed`, and answers its ID. */
    addTable(parent = templateId, { trashed = false } = {}) {
      const tableId = randomUUID();
      facts.documents[tableId] = documentRow(tableId, {
        kind: "table",
        title: "Figures",
        parentDocumentId: parent,
        deletedAt: trashed ? AT : null,
      });
      return tableId;
    },
    /** Gives the template a picture named `name` in its Media, and answers its ID. */
    addPicture(name) {
      const assetId = randomUUID();
      facts.assets[assetId] = {
        id: assetId,
        tenantId: id("T"),
        status: "validated",
        contentType: "image/png",
        byteLength: 10,
        contentHash: sha(assetId),
        owners: [],
      };
      media.push({ documentId: templateId, assetId, name });
      return assetId;
    },
    publicationId: () => facts.documents[templateId].publicationId,
    documentsStored: () => stored.filter((entry) => entry.document),
    /** Today's create, sent the template's text by the browser or an assistant. */
    createWithText: (yaml, person = "bob") =>
      services[kind === "story" ? "createStory" : "create"]({
        actor: people[person],
        requestId: "req",
        input: {
          folderId: id("team"),
          title: "New",
          yaml,
          ...(kind !== "story" && {
            kind,
            schemaVersion: "1",
            dependencySelections: [],
          }),
        },
      }),
  };
}
