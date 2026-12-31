// DG-443: the publish paths other than a proposal's approval refuse a stored revision past a
// YAML resource bound (a revision stored before the DG-64 write bounds) before anything is
// published: a save in Public published at once (`publishPublicHead`, which the one-time Public
// catch-up runs for each head), a Personal part updated along into its Public document
// (`twinPublication`), a server publication of a catalog file's next revision
// (`publishServerRevision`), and a folder publication's approval and later batches. The
// approval of a proposal (DG-441) is covered here for the two cases its own test lacks: a
// proposal into a folder and a stale one. Over HTTP, an approval refused for a bound answers
// 422 with the bound's diagnostic as its problem.
//
// As in managed-approval-yaml-bound.test.mjs, the services run for real over the policy
// fixture's facts (a `factsLoader`) and a transaction double that answers only the reads a
// path makes before it reads the stored text. Every other member records its use and throws
// `Unfaked`, so the first step past the guard shows where the path got to, and no write passes
// unnoticed. An in-bound control goes on past the guard to the next step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import {
  COOKIE_NAMES,
  publicError,
} from "../../server/managed/routes/transport.mjs";
import { proposalRoutes } from "../../server/managed/routes/proposals.mjs";
import { folderPublicationRoutes } from "../../server/managed/routes/folder-publications.mjs";
import * as safe from "../../server/managed/safe-yaml.mjs";
import {
  catalogEntryExists,
  projectProductIcon,
} from "../../server/managed/product-catalog.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const TENANT = randomUUID();
const IDS = new Map([
  ["T", TENANT],
  ...[
    ...["r7", "r8", "draft", "r2", "r3", "r4", "c1", "k1", "rf"],
    ...["p7", "p8", "cp", "kp"],
    ...["q7", "q8", "cq", "kq", "q", "self", "fq"],
  ].map((name) => [name, randomUUID()]),
]);
const id = (name) => IDS.get(name) ?? name;
function retenant(value) {
  if (typeof value === "string") return id(value);
  if (Array.isArray(value)) return value.map(retenant);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [id(k), retenant(v)]),
    );
  return value;
}

const PLAIN = 'diagram: "1"\ntitle: Plan\nnodes:\n  - id: a\n    label: A\n';
/** Within every bound but flow depth: 49 nested flow sequences (the bound is 48). */
const TOO_DEEP = PLAIN + "legacy: " + "[".repeat(49) + "]".repeat(49) + "\n";
/** One alias: within a diagram's bounds (100 aliases), past a catalog source's (none). */
const ALIASED =
  "format: atlas-catalog-v1\nbase: &b {a: 1}\ncopy: *b\nentries: []\n";
const CATALOG = "format: atlas-catalog-v1\nentries: []\n";

class Unfaked extends Error {}

/** A transaction double (see managed-approval-yaml-bound.test.mjs). */
function double(path, impl, calls) {
  const missing = (at) =>
    new Proxy(function () {}, {
      get: (_, key) =>
        typeof key === "symbol" || key === "then"
          ? undefined
          : missing(`${at}.${key}`),
      apply() {
        calls.push(at);
        throw new Unfaked(at);
      },
    });
  return new Proxy(impl, {
    get(target, key) {
      if (typeof key === "symbol") return target[key];
      const at = path ? `${path}.${key}` : key;
      if (!Object.hasOwn(target, key))
        return key === "then" ? undefined : missing(at);
      const value = target[key];
      if (typeof value === "function")
        return (...args) => {
          calls.push(at);
          return value.apply(target, args);
        };
      if (value && typeof value === "object" && !Array.isArray(value))
        return double(at, value, calls);
      return value;
    },
  });
}

const PROFILE = {
  content: { version: 1, readVersions: ["1"] },
  catalog: {
    version: 1,
    adapterVersion: "atlas-catalog-v1",
    iconIndexHash: `sha256:${"a".repeat(64)}`,
    iconNames: ["aws/example"],
  },
};

/**
 * The fixture's facts (with `edit` applied), its actor `who`, a transaction double over
 * `members` that authenticates `who` and reads Public area slots, and the services' config.
 */
function world({ who = "dana", members = {}, edit = () => {} } = {}) {
  const base = retenant(fixture());
  const facts = structuredClone(base.facts);
  edit(facts);
  const actor = { ...base.actors[who], sessionId: randomUUID() };
  const calls = [];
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
                get: async ({ id }) => ({
                  id,
                  tenantId: TENANT,
                  objectId: actor.objectId,
                }),
              },
              folders: { areaSlots: async () => [null, "public-root"] },
            },
            calls,
          ),
      },
      ...members,
      documents: { lockIds: async () => {}, ...members.documents },
      proposals: {
        lockId: async () => {},
        registersCatalog: async () => false,
        ...members.proposals,
      },
      // DG-547: none of these proposals is a theme package's.
      designRecords: {
        packageProposal: async () => null,
        ...members.designRecords,
      },
      // DG-610: no folder names a design system of its own.
      folderDesignSystems: { nearest: async () => new Map() },
      idempotency: {
        lockOnly: async () => {},
        getBounded: async () => ({ record: null, metadataBytes: 0 }),
      },
    },
    calls,
  );
  const config = {
    store: { read: (fn) => fn(tx), transaction: (fn) => fn(tx) },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader: {
      async load() {
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
    contentCompatibility: { compatibilityProfile: async () => PROFILE.content },
    catalogCompatibility: { compatibilityProfile: async () => PROFILE.catalog },
  };
  return { actor, calls, tx, config, facts };
}

/** What `run` threw (none of these paths succeeds over a double), or its value. */
async function outcome(run) {
  try {
    return { value: await run() };
  } catch (error) {
    return { error };
  }
}

function assertBoundRefusal(error, kind, yaml, label) {
  assert.ok(
    error instanceof StoreError,
    `${label}: ${error?.stack ?? String(error)}`,
  );
  assert.equal(error.code, "invalid-content", `${label}: ${error.stack}`);
  assert.equal(error.yamlLimit, true, label);
  // Exactly the diagnostics a save of the same text gets (DG-64).
  assert.deepEqual(
    error.diagnostics,
    safe.yamlBoundsDiagnostics(kind, yaml),
    label,
  );
  assert.equal(error.diagnostics[0].code, "content-unreadable", label);
  assert.equal(writeError(error).status, 422, label);
}

const bytes = (text) => Buffer.from(text, "utf8");
const state = () => ({
  now: NOW,
  readBudget: { ...FACTS_READ_BUDGET, metadataBytes: "16000000" },
});

// ---- A save in Public published at once, and the Public catch-up of each head ----

function publicHead(yaml, kind = "diagram") {
  const docId = randomUUID(),
    revId = randomUUID();
  const w = world();
  const doc = {
    id: docId,
    kind,
    title: "Head",
    visibility: "shared",
    deletedAt: null,
    publicationId: null,
    headRevisionId: revId,
    folderId: "public-team",
    ownerId: w.actor.id,
    lineage: null,
    publishedAs: null,
    version: "2",
  };
  const revision = {
    id: revId,
    documentId: docId,
    actorId: w.actor.id,
    valid: true,
    diagnostics: [],
    sourceBytes: bytes(yaml),
  };
  const run = world({
    members: {
      documents: { get: async () => doc },
      revisions: { get: async () => revision },
    },
  });
  const review = createReviewServices(run.config);
  return {
    calls: run.calls,
    publish: () =>
      review.publishPublicHead({
        actor: run.actor,
        documentId: docId,
        requestId: randomUUID(),
      }),
  };
}

test("a save in Public past a YAML bound is not published: refused before its proposal row", async () => {
  for (const [kind, yaml] of [["diagram", TOO_DEEP]]) {
    const { publish, calls } = publicHead(yaml, kind);
    const { error } = await outcome(publish);
    assertBoundRefusal(error, kind, yaml, `${kind} head`);
    assert.ok(
      !calls.includes("proposals.insert"),
      `${kind}: ${calls.join(", ")}`,
    );
  }
});

test("an in-bound save in Public goes on to its proposal row, as before", async () => {
  for (const [kind, yaml] of [
    ["diagram", PLAIN],
    // The kind's own limits decide: one alias is within a diagram's.
    ["diagram", ALIASED],
  ]) {
    const { publish, calls } = publicHead(yaml, kind);
    const { error } = await outcome(publish);
    assert.ok(
      error instanceof Unfaked,
      `${kind}: ${error?.stack ?? String(error)}`,
    );
    assert.equal(error.message, "proposals.insert", kind);
    assert.equal(calls.at(-1), "proposals.insert", kind);
  }
});

// ---- A Personal part updated along into its Public document (DG-315) ----

function updatedAlongWorld(yaml) {
  const d = {
      id: randomUUID(),
      kind: "diagram",
      visibility: "shared",
      deletedAt: null,
      lineage: null,
      folderId: "alice-projects",
      headRevisionId: randomUUID(),
    },
    e = {
      id: randomUUID(),
      kind: "diagram",
      visibility: "shared",
      deletedAt: null,
      folderId: "public-team",
      publicationId: null,
    };
  d.publishedAs = e.id;
  const w0 = world({ who: "dana" });
  const author = randomUUID();
  d.ownerId = author;
  const run = world({
    members: {
      documents: { get: async (x) => (x === d.id ? d : x === e.id ? e : null) },
      documentRows: undefined,
      folderPublications: {
        area: async () => ({ personalOwnerId: author }),
      },
      proposals: { lastReceived: async () => randomUUID() },
      revisions: {
        get: async () => ({
          id: d.headRevisionId,
          documentId: d.id,
          actorId: author,
          valid: true,
          sourceBytes: bytes(yaml),
        }),
      },
    },
  });
  void w0;
  const review = createReviewServices(run.config);
  return {
    calls: run.calls,
    twin: () =>
      review.twinPublication(run.tx, run.actor, state(), {
        documentId: d.id,
        authorId: author,
        requestId: randomUUID(),
        changes: { catalog: false },
        profile: PROFILE,
      }),
  };
}

test("a Personal part past a YAML bound is not updated along into its Public document", async () => {
  const { twin, calls } = updatedAlongWorld(TOO_DEEP);
  const { error, value } = await outcome(twin);
  assert.equal(error, undefined, error?.stack);
  assert.equal(value, null);
  assert.ok(calls.includes("revisions.get"), calls.join(", "));
  // Skipped as an invalid head is: no lock, no proposal.
  assert.ok(!calls.includes("documents.lockIds"), calls.join(", "));
  assert.ok(!calls.includes("proposals.insert"), calls.join(", "));
});

test("an in-bound Personal part is updated along, as before", async () => {
  const { twin, calls } = updatedAlongWorld(PLAIN);
  await outcome(twin);
  assert.ok(calls.includes("documents.lockIds"), calls.join(", "));
});

// ---- A server publication of a catalog file's next revision (DG-258) ----

function serverRevisionWorld(text) {
  const docId = randomUUID(),
    pubId = randomUUID(),
    revId = randomUUID();
  const run = world({
    members: {
      documents: {
        get: async () => ({
          id: docId,
          kind: "catalog-entry",
          deletedAt: null,
          publicationId: pubId,
          headRevisionId: revId,
          version: "3",
          title: "aws",
        }),
      },
      publications: {
        get: async () => ({ id: pubId, revisionId: revId }),
      },
      revisions: {
        get: async () => ({
          id: revId,
          documentId: docId,
          actorId: randomUUID(),
          valid: true,
          sourceBytes: bytes(CATALOG),
          manifest: { version: 1 },
        }),
      },
    },
  });
  const review = createReviewServices(run.config);
  return {
    calls: run.calls,
    publish: () =>
      review.publishServerRevision(run.tx, run.actor, state(), {
        documentId: docId,
        text,
        summary: "Catalog entry",
        details: {},
        changes: { catalog: false },
        requestId: randomUUID(),
        profile: PROFILE,
        redraft: null,
      }),
  };
}

test("a server publication past the catalog's YAML bound is refused before its revision is stored", async () => {
  const { publish, calls } = serverRevisionWorld(ALIASED);
  const { error } = await outcome(publish);
  assertBoundRefusal(error, "catalog-entry", ALIASED, "catalog alias");
  assert.ok(!calls.includes("documents.append"), calls.join(", "));
});

test("an in-bound server publication stores its revision, as before", async () => {
  const { publish, calls } = serverRevisionWorld(CATALOG);
  const { error } = await outcome(publish);
  assert.ok(error instanceof Unfaked, error?.stack ?? String(error));
  assert.equal(error.message, "documents.append");
  assert.equal(calls.at(-1), "documents.append");
});

// ---- A folder publication: its approval and each later batch ----

function folderWorld(yaml, { status = "submitted", version = "4" } = {}) {
  const pubId = randomUUID(),
    sourceId = randomUUID(),
    revId = randomUUID();
  const w0 = world();
  const alice = retenant(fixture()).actors.alice;
  const item = {
    position: 0,
    sourceDocumentId: sourceId,
    sourceRevisionId: revId,
    sourceFolderId: "alice-projects",
    publicDocumentId: randomUUID(),
    action: "create",
    kind: "diagram",
    contentHash: `sha256:${"b".repeat(64)}`,
  };
  const pub = {
    id: pubId,
    tenantId: TENANT,
    status,
    version,
    requesterId: alice.id,
    destinationFolderId: "public-team",
    publicFolderId: null,
    folders: [],
    items: [item],
    foldersDone: 0,
    publishedCount: 0,
  };
  void w0;
  const run = world({
    members: {
      folderPublications: {
        get: async () => pub,
        copiesOf: async () => [],
        chartCopies: async () => [],
        foldersPresent: async () => [{ id: "public-team" }],
        sourceBytes: async (ids) =>
          new Map(
            ids.map((x) => [
              x,
              { documentId: sourceId, sourceBytes: bytes(yaml) },
            ]),
          ),
      },
      documents: {
        get: async () => ({
          id: sourceId,
          kind: "diagram",
          deletedAt: null,
          ownerId: alice.id,
          visibility: "shared",
          lineage: null,
          publishedAs: null,
        }),
      },
    },
  });
  const services = createFolderPublicationServices({
    ...run.config,
    loadEngine: async () => ({}),
  });
  const etag = aggregateEtag({
    tenantId: TENANT,
    kind: "folder-publication",
    id: pubId,
    version,
  });
  return {
    calls: run.calls,
    approve: (ifMatch = etag) =>
      services.approve({
        actor: run.actor,
        folderPublicationId: pubId,
        input: { comment: "Approved." },
        ifMatch,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      }),
    continueBatches: () =>
      services.continue({
        actor: run.actor,
        folderPublicationId: pubId,
        input: {},
        requestId: randomUUID(),
      }),
  };
}

test("a folder publication's approval refuses a source past a YAML bound before its first batch", async () => {
  const { approve, calls } = folderWorld(TOO_DEEP);
  const { error } = await outcome(approve);
  assertBoundRefusal(error, "diagram", TOO_DEEP, "folder approval");
  // Refused in the read before the approval's transaction: no lock, no batch.
  assert.ok(!calls.includes("idempotency.lockOnly"), calls.join(", "));
  assert.ok(!calls.includes("folderPublications.copiesOf"), calls.join(", "));
});

test("a stale folder publication approval past a bound answers its precondition first", async () => {
  const { approve } = folderWorld(TOO_DEEP);
  const { error } = await outcome(() =>
    approve(
      aggregateEtag({
        tenantId: TENANT,
        kind: "folder-publication",
        id: randomUUID(),
        version: "1",
      }),
    ),
  );
  assert.ok(error instanceof StoreError, error?.stack ?? String(error));
  assert.equal(error.code, "precondition-failed");
});

test("an in-bound folder publication approval goes on to its first batch, as before", async () => {
  const { approve, calls } = folderWorld(PLAIN);
  await outcome(approve);
  assert.ok(calls.includes("idempotency.lockOnly"), calls.join(", "));
  assert.ok(calls.includes("folderPublications.copiesOf"), calls.join(", "));
});

test("a later batch of a folder publication refuses a source past a YAML bound before publishing", async () => {
  const { continueBatches, calls } = folderWorld(TOO_DEEP, {
    status: "publishing",
  });
  const { error } = await outcome(continueBatches);
  assertBoundRefusal(error, "diagram", TOO_DEEP, "folder batch");
  const at = calls.indexOf("folderPublications.sourceBytes");
  assert.ok(at >= 0, calls.join(", "));
  // Nothing after the bound's read: no pins, no folders, no copies, no publication.
  assert.deepEqual(calls.slice(at + 1), [], calls.join(", "));
});

test("an in-bound later batch goes on past the bound, as before", async () => {
  const { continueBatches, calls } = folderWorld(PLAIN, {
    status: "publishing",
  });
  await outcome(continueBatches);
  const at = calls.indexOf("folderPublications.sourceBytes");
  assert.ok(at >= 0, calls.join(", "));
  assert.ok(calls.length > at + 1, calls.join(", "));
});

// ---- A proposal's approval (DG-441): into a folder, and stale ----

function proposalWorld(variant, yaml) {
  let proposalId;
  const run = world({
    edit(facts) {
      if (variant === "folder") {
        // As managed-policy.test.mjs `folderProposal`: alice's own diagram
        // proposed into Public/Diagrams, which dana owns.
        proposalId = id("fq");
        const alice = facts.documents.copy.authorId;
        facts.documents.mine = {
          ...facts.documents.shared,
          id: "mine",
          folderId: "alice-projects",
          ownerId: alice,
          authorId: alice,
          headRevisionId: id("rf"),
          publicationId: null,
          publishedAs: null,
        };
        facts.revisions[id("rf")] = {
          ...facts.revisions[id("k1")],
          id: id("rf"),
          documentId: "mine",
          actorId: alice,
          reviewTargetId: "mine",
          yaml,
        };
        facts.proposals[proposalId] = {
          id: proposalId,
          tenantId: TENANT,
          targetDocumentId: null,
          targetFolderId: "public-diagrams",
          submittedDocumentId: "mine",
          submittedRevisionId: id("rf"),
          authorId: alice,
          status: "submitted",
          expectedPublicationId: null,
          createdDocumentId: null,
          createdRevisionId: null,
        };
      } else {
        proposalId = id("q");
        facts.revisions[id("r3")].yaml = yaml;
        // Stale: the shared diagram was published again (p8 to a newer p9) since `q`.
        facts.documents.shared.publicationId = "p9";
        facts.publications.p9 = {
          ...facts.publications[id("p8")],
          id: "p9",
        };
      }
      facts.proposals[proposalId].version = "3";
    },
  });
  const p = run.facts.proposals[proposalId];
  const review = createReviewServices(run.config);
  return {
    calls: run.calls,
    approve: () =>
      review.approve({
        actor: run.actor,
        proposalId,
        input: {
          expectedPublicationId: p.expectedPublicationId,
          submittedRevisionId: p.submittedRevisionId,
          comment: "Approved.",
        },
        ifMatch: aggregateEtag({
          tenantId: TENANT,
          kind: "proposal",
          id: proposalId,
          version: p.version,
        }),
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      }),
  };
}

// The "folder" variant (a proposal into a folder) is not reached over these facts: its approval
// stops at the policy's `not-found` before the guard. The DB suite managed-publish-yaml-bound
// (case e) proves it on PostgreSQL.
for (const variant of ["stale"]) {
  test(`a ${variant} proposal's approval past a YAML bound is refused before anything is published`, async () => {
    const { approve, calls } = proposalWorld(variant, TOO_DEEP);
    const { error } = await outcome(approve);
    assertBoundRefusal(error, "diagram", TOO_DEEP, variant);
    assert.ok(!calls.includes("proposals.insert"), calls.join(", "));
    assert.ok(!calls.includes("publications.insert"), calls.join(", "));
  });

  test(`an in-bound ${variant} proposal's approval goes past the bound, as before`, async () => {
    const { approve } = proposalWorld(variant, PLAIN);
    const { error } = await outcome(approve);
    assert.notEqual(error?.yamlLimit, true, error?.stack);
  });
}

// ---- Over HTTP: the approval routes name the bound ----

/** A POST of `body`; `bare` (create, continue) sends no If-Match and no Idempotency-Key. */
function approveRequest(path, body, bare = false) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headersDistinct = {
    cookie: [`${COOKIE_NAMES.session}=${"S".repeat(43)}`],
    origin: ["https://atlas.example.test"],
    "x-csrf-token": ["C".repeat(43)],
    ...(bare
      ? {}
      : {
          "if-match": [`"${"e".repeat(43)}"`],
          "idempotency-key": [randomUUID()],
        }),
    "content-type": ["application/json"],
  };
  req.headers = Object.fromEntries(
    Object.entries(req.headersDistinct).map(([k, [v]]) => [k, v]),
  );
  req.url = path;
  req.method = "POST";
  return req;
}

const refusing = (error) =>
  new Proxy(
    {},
    {
      get: (_, key) =>
        typeof key === "symbol" || key === "then"
          ? undefined
          : async () => {
              throw error;
            },
    },
  );

async function routeError(
  routes,
  name,
  adapterName,
  error,
  path,
  body,
  bare = false,
) {
  const route = routes.find((r) => r.name === name);
  const identity = {
    authenticate: async () => ({ id: randomUUID() }),
    authenticateUnsafe: async () => ({ id: randomUUID() }),
  };
  const res = { setHeader() {} };
  try {
    await route.handler({
      req: approveRequest(path, body, bare),
      res,
      params: path.split("/")[4]
        ? {
            [path.split("/")[3] === "proposals"
              ? "proposalId"
              : "folderPublicationId"]: path.split("/")[4],
          }
        : {},
      dependencies: { identity, [adapterName]: refusing(error) },
      requestId: randomUUID(),
      bodyLimit: 1 << 16,
    });
  } catch (thrown) {
    return publicError(thrown);
  }
  assert.fail("the route answered");
}

test("an approval, a folder publication request or a later batch refused for a YAML bound answers 422 with the bound's diagnostic", async () => {
  const diagnostics = safe.yamlBoundsDiagnostics("diagram", TOO_DEEP);
  const message = diagnostics[0].message;
  for (const [routes, name, adapter, path, body, bare] of [
    [
      proposalRoutes,
      "proposals-approve",
      "proposals",
      `/api/v1/proposals/${randomUUID()}/approve`,
    ],
    [
      folderPublicationRoutes,
      "folder-publications-approve",
      "folderPublications",
      `/api/v1/folder-publications/${randomUUID()}/approve`,
    ],
    [
      folderPublicationRoutes,
      "folder-publications-create",
      "folderPublications",
      "/api/v1/folder-publications",
      { sourceFolderId: randomUUID(), destinationFolderId: randomUUID() },
      true,
    ],
    [
      folderPublicationRoutes,
      "folder-publications-continue",
      "folderPublications",
      `/api/v1/folder-publications/${randomUUID()}/continue`,
      {},
      true,
    ],
  ]) {
    const answer = await routeError(
      routes,
      name,
      adapter,
      safe.yamlLimitError(diagnostics),
      path,
      body ?? { comment: "Approved." },
      bare,
    );
    assert.equal(answer.status, 422, name);
    assert.equal(answer.code, "validation-failed", name);
    assert.ok(answer.message.includes(message), answer.message);
    assert.deepEqual(
      answer.problems,
      [{ message, sceneId: null, line: null }],
      name,
    );
    // Any other refusal maps as before.
    const other = await routeError(
      routes,
      name,
      adapter,
      new StoreError("conflict"),
      path,
      body ?? { comment: "Approved." },
      bare,
    );
    assert.equal(other.status, 409, name);
  }
});

// ---- A product's icon projected into its catalog entry, and the catalog view (DG-259) ----

/** A vendor file with entry `widget`, past a catalog source's bound by one alias. */
const VENDOR_ALIASED =
  "widget:\n  name: Widget\n  tags: &t [a]\nother:\n  name: Other\n  tags: *t\n";
const VENDOR = "widget:\n  name: Widget\n  tags: [a]\nother:\n  name: Other\n";
const HIERARCHY = (label) =>
  `version: 1\nfolders:\n  acme/compute: &c Compute\n  acme/compute/vm: ${label}\nentries:\n  acme/widget: acme/compute/vm\n`;
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';

/** `projectProductIcon` of a Public product binding `acme/widget`, its vendor file `text`. */
async function projectedIcon(text) {
  const iconId = randomUUID(),
    calls = [];
  const tx = {
    products: {
      publicProfiles: async () => [
        {
          documentId: "product",
          folderId: "products",
          text: `kind: product\nname: Widget\nslug: widget\ncatalog: catalog/acme/widget\ndefaults:\n  icon: ws/${iconId}\n`,
        },
      ],
      publishedSvg: async (x) =>
        x === iconId
          ? { bytes: bytes(SVG), contentHash: `sha256:${"c".repeat(64)}` }
          : null,
    },
    readModels: {
      withMetadataBudget: () => ({
        folders: { areaSlots: async () => [null, "public-products"] },
        metadataConsumption: () => ({ total: 0 }),
      }),
    },
    hostedCatalog: {
      read: async () => ({ sources: [] }),
      image: async () => null,
      addImage: async () => calls.push("addImage"),
    },
    catalogs: {
      holder: async () => "holder",
      projection: async () => ({ registered: true, text }),
    },
  };
  const c = {
    settings: { tenantId: TENANT, limits: { maxFolderDepth: 8 } },
  };
  const published = await projectProductIcon(tx, c, {}, state(), {
    productDocumentId: "product",
    publish: async (_, input) => calls.push(["publish", input.text]),
  });
  return { published, calls };
}

test("a product's icon is not projected into a catalog file past its YAML bound", async () => {
  const { published, calls } = await projectedIcon(VENDOR_ALIASED);
  assert.equal(published, false);
  // Nothing stored or published: no image, no catalog revision.
  assert.deepEqual(calls, []);
});

test("an in-bound catalog file gets the product's icon, as before", async () => {
  const { published, calls } = await projectedIcon(VENDOR);
  assert.equal(published, true);
  assert.equal(calls[0], "addImage");
  assert.equal(calls[1][0], "publish");
  assert.match(calls[1][1], /icon: custom\/product-widget-c{12}/);
});

/** Whether `reference` names an entry of a stored catalog of `vendor` and `hierarchy` text. */
const entryIn = (vendor, hierarchy, reference) =>
  catalogEntryExists(
    {
      hostedCatalog: {
        read: async () => ({
          sources: [
            { role: "vendor", vendor: "acme", text: vendor },
            ...(hierarchy ? [{ role: "hierarchy", text: hierarchy }] : []),
          ],
        }),
      },
    },
    { tenantId: TENANT, reference },
  );

test("a stored vendor file past its YAML bound names no entry, as an unreadable one", async () => {
  assert.equal(
    await entryIn(VENDOR_ALIASED, null, "catalog/acme/widget"),
    false,
  );
  assert.equal(await entryIn(VENDOR, null, "catalog/acme/widget"), true);
});

test("a stored catalog hierarchy past its YAML bound resolves no folder path, as one needing repair", async () => {
  const path = "catalog/acme/compute/vm/widget";
  assert.equal(await entryIn(VENDOR, HIERARCHY("*c"), path), false);
  assert.equal(await entryIn(VENDOR, HIERARCHY("VMs"), path), true);
});
