// DG-610: the world of the Public brand check's service tests (brand-folder-publication.test.mjs,
// brand-review-publication.test.mjs): the policy fixture's facts and a transaction double, as in
// managed-publish-yaml-bound.test.mjs. The services run for real; every member that is not faked
// records its use and throws `Unfaked`, so no write passes unnoticed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import { failure } from "../../server/managed/http.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { storeError } from "../../server/managed/store-errors.mjs";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import { PLAIN_DOCUMENT_DESIGN } from "../../src/themes/corporate/document-designs.mjs";

/** A valid manifest of each design kind (an invalid one is no design), and its name's key. */
const DESIGN_MANIFESTS = {
  theme: ["theme", CORPORATE_THEME],
  "story-template": ["template", await sampleDesign()],
  "document-design": ["design", PLAIN_DOCUMENT_DESIGN],
};

export const TENANT = randomUUID();
const base0 = fixture();
const IDS = new Map([
  ["T", TENANT],
  ...[
    ...["r7", "r8", "draft", "r2", "r3", "r4", "c1", "k1", "rf"],
    ...["p7", "p8", "cp", "kp"],
    ...["q7", "q8", "cq", "kq", "q", "self", "fq"],
    ...Object.keys(base0.facts.folders),
    "shared",
    // The administrator, whose evidence is read by UUID.
    ...["erin", "entra-erin"],
  ].map((name) => [name, randomUUID()]),
]);
/** The UUID a fixture name (a folder, a revision) stands for here. */
export const idOf = (name) => IDS.get(name) ?? name;
function renamed(value) {
  if (typeof value === "string") return idOf(value);
  if (Array.isArray(value)) return value.map(renamed);
  if (value && typeof value === "object")
    return Object.fromEntries(
      // "restricted" and "shared" name a folder and a document, and are modes too.
      Object.entries(value).map(([k, v]) => [
        idOf(k),
        ["accessMode", "visibility"].includes(k) ? v : renamed(v),
      ]),
    );
  return value;
}

export class Unfaked extends Error {}
const missing = (at, calls) =>
  new Proxy(function () {}, {
    get: (_, key) =>
      typeof key === "symbol" || key === "then"
        ? undefined
        : missing(`${at}.${key}`, calls),
    apply() {
      calls.push(at);
      throw new Unfaked(at);
    },
  });
function double(path, impl, calls) {
  return new Proxy(impl, {
    get(target, key) {
      if (typeof key === "symbol") return target[key];
      const at = path ? `${path}.${key}` : key;
      if (!Object.hasOwn(target, key))
        return key === "then" ? undefined : missing(at, calls);
      const value = target[key];
      if (typeof value === "function")
        return (...args) => {
          calls.push(at);
          return value.apply(target, args);
        };
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        !(value instanceof Map)
      )
        return double(at, value, calls);
      return value;
    },
  });
}

/**
 * `store.read` and `store.transaction` as the real store hands on what their callback throws
 * (postgres.mjs, `run` and `readShared`): a `StoreError` as it is, anything else as the
 * `StoreError` that `storeError` makes of it, the original in its `cause`. Its connection work
 * (rollback, a read run again after a changed plan) has no place in a double.
 */
const storeCall = (tx) => async (fn) => {
  try {
    return await fn(tx);
  } catch (error) {
    throw storeError(error, "callback");
  }
};

/**
 * The design reads over `designs`, the published designs in their order: `{ kind, name }` with,
 * where it matters, the `documentId` (several versions of one design share it, the last is
 * current), the `version` and `manifest`, and the design package (`packageId`) it belongs to.
 */
export function designReads(designs) {
  const rows = designs.map((d) => ({
      version: "1.0.0",
      documentId: randomUUID(),
      ...d,
      publicationId: randomUUID(),
      revisionId: randomUUID(),
    })),
    textOf = (d) => {
      const [key, manifest] = DESIGN_MANIFESTS[d.kind];
      return JSON.stringify({
        ...manifest,
        [key]: d.name,
        version: d.version,
        ...d.manifest,
      });
    };
  return {
    designPublications: async () =>
      rows.map((d, n) => ({
        publicationId: d.publicationId,
        number: n + 1,
        documentId: d.documentId,
        kind: d.kind,
        revisionId: d.revisionId,
        createdAt: new Date(NOW + n).toISOString(),
        current: rows.findLast((x) => x.documentId === d.documentId) === d,
      })),
    revisionTexts: async (ids) =>
      new Map(
        rows
          .filter((d) => ids.includes(d.revisionId))
          .map((d) => [d.revisionId, textOf(d)]),
      ),
    approvedRecords: async () => new Map(),
    defaults: async () => ({
      theme: null,
      "story-template": null,
      "document-design": null,
    }),
    packagePublications: async () => [],
    packageMemberships: async (ids) =>
      new Map(
        rows
          .filter((d) => d.packageId && ids.includes(d.documentId))
          .map((d) => [
            d.documentId,
            { packageDocumentId: d.packageId, kind: d.kind, name: d.name },
          ]),
      ),
  };
}

/**
 * The services' `config`, the actor `who`, the transaction double `tx` over `members` and the
 * `calls` it took. `settings` are the workspace's brand settings (mutable: the check reads them
 * each time). `systems` maps a folder id to the design package whose system is nearest to it,
 * `packages` a package id to `{ folderId, title }`, and `designs` are the published designs
 * (`designReads`).
 */
export function brandWorld({
  who = "dana",
  members = {},
  edit = () => {},
  settings = {},
  systems = {},
  packages = {},
  designs = [],
} = {}) {
  const base = renamed(fixture()),
    facts = structuredClone(base.facts);
  edit(facts);
  const actor = { ...base.actors[who], sessionId: randomUUID() },
    calls = [],
    brand = { offBrandPublic: false, folderSystemsPublic: false, ...settings };
  // The slot of each folder up to its tree root, the folder's own first.
  const slotsOf = (id) => {
    const slots = [];
    for (let f = facts.folders[id]; f; f = facts.folders[f.parentId])
      slots.push(f.slot);
    return slots;
  };
  const tx = double(
    "",
    {
      policyEpoch: 9,
      canWrite: () => true,
      write: () => {},
      sessions: { getValid: async ({ id }) => ({ id, subjectId: actor.id }) },
      readModels: {
        withMetadataBudget: () =>
          double(
            "metadata",
            {
              metadataConsumption: () => ({ total: 0 }),
              subjects: {
                // Falls back to the two single reads.
                getWithSession: async () => null,
                get: async ({ id }) => ({
                  id,
                  tenantId: TENANT,
                  objectId: actor.objectId,
                }),
              },
              folders: { areaSlots: async ({ id }) => slotsOf(id) },
            },
            calls,
          ),
      },
      brandSettings: { get: async () => ({ ...brand }) },
      folderDesignSystems: {
        nearest: async (ids) =>
          new Map(
            ids
              .filter((id) => systems[id])
              .map((id) => [id, { folderId: id, packageId: systems[id] }]),
          ),
      },
      query: async (sql, [id]) => {
        if (!sql.startsWith("SELECT folder_id,title FROM documents"))
          throw new Unfaked(sql);
        const p = packages[id];
        return { rows: p ? [{ folder_id: p.folderId, title: p.title }] : [] };
      },
      ...members,
      documents: { lockIds: async () => {}, ...members.documents },
      proposals: {
        lockId: async () => {},
        registersCatalog: async () => false,
        ...members.proposals,
      },
      designRecords: {
        packageProposal: async () => null,
        ...designReads(designs),
        ...members.designRecords,
      },
      idempotency: {
        lockOnly: async () => {},
        getBounded: async () => ({ record: null, metadataBytes: 0 }),
        ...members.idempotency,
      },
    },
    calls,
  );
  const config = {
    store: { read: storeCall(tx), transaction: storeCall(tx) },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader: {
      async load() {
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
    contentCompatibility: {
      compatibilityProfile: async () => ({ version: 1, readVersions: ["1"] }),
    },
    catalogCompatibility: {
      compatibilityProfile: async () => ({
        version: 1,
        adapterVersion: "atlas-catalog-v1",
        iconIndexHash: `sha256:${"a".repeat(64)}`,
        iconNames: ["aws/example"],
      }),
    },
  };
  return { actor, actors: base.actors, brand, calls, config, facts, tx };
}

/**
 * What `run` threw, or its value. A member that is not faked stays what it is, an `Unfaked`: the
 * store's `store-unavailable` around it is taken off, so no test reads it as a refusal.
 */
export async function outcome(run) {
  try {
    return { value: await run() };
  } catch (error) {
    const unfaked =
      error?.code === "store-unavailable" && error.cause instanceof Unfaked;
    return { error: unfaked ? error.cause : error };
  }
}
/**
 * What a client is sent for `error`, over HTTP and over MCP: the two bodies. `mapError` is the
 * tool's own mapping where it is not the default one.
 */
export function answers(error, mapError) {
  const refused = publicError(writeError(error)),
    sent = [],
    res = {
      writeHead() {},
      setHeader() {},
      end: (body) => sent.push(String(body ?? "")),
    };
  failure(
    { method: "POST", headers: {} },
    res,
    refused.status,
    refused.code,
    refused.message,
    "request",
    refused.problems,
    refused.rule,
    refused.brandRefusal,
  );
  const tool = toolError(error, { requestId: "request", mapError });
  const bodies = [JSON.parse(sent.at(-1)), JSON.parse(tool.content[0].text)];
  // Both say why under `error`: two missing sentences must never compare as equal.
  for (const body of bodies) {
    assert.equal(typeof body.error, "string", JSON.stringify(body));
    assert.notEqual(body.error.trim(), "", JSON.stringify(body));
  }
  return bodies;
}
export const bytes = (text) => Buffer.from(text, "utf8");
