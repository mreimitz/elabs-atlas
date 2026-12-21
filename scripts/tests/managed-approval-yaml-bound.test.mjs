// DG-441: approving a proposal whose submitted revision is past a YAML resource bound (a
// revision stored before the DG-64 write bounds) is refused before anything is published: the
// approval's transaction throws the same 422 `invalid-content` a save of that text gets (one
// `content-unreadable` diagnostic, `yamlLimit: true`) before any check reads the text and
// before any write. An in-bound submission goes on past that point exactly as before.
//
// The review services run for real over the policy fixture's facts (a `factsLoader`) and a
// transaction double that answers only the authentication, lock and idempotency reads an
// approval makes before it reads the submitted text. Every other transaction member records
// its use and throws `Unfaked`, so the first step past the guard shows where the approval got
// to, and no write can pass unnoticed: the refusal comes before every write member (the
// publication, the proposal's status, the events and the idempotent result, which an approval
// stores only on success, `finishApproval`), so the store's transaction has nothing to commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import * as safe from "../../server/managed/safe-yaml.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const TENANT = randomUUID();
/**
 * The fixture's tenant and its revision, publication and proposal ids (and the two this test
 * adds), as the request checks take them: UUIDs. Document and folder ids stay names.
 */
const IDS = new Map([
  ["T", TENANT],
  ...[
    ...["r7", "r8", "draft", "r2", "r3", "r4", "c1", "k1", "k2"],
    ...["p7", "p8", "cp", "kp"],
    ...["q7", "q8", "cq", "kq", "q", "self", "kq2"],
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

class Unfaked extends Error {}

/**
 * A transaction double: `impl`'s members, each call recorded in `calls` as its path; any
 * other member is a callable that records its path and throws `Unfaked` when called.
 */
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

/** What an approval may do before it reads the submitted text: authenticate, lock, look up. */
const BEFORE_TEXT = new Set([
  // DG-547: whether the proposal is a theme package's, before any lock.
  "designRecords.packageProposal",
  // The write-transaction probe (service-context.mjs `operationMutates`): it writes nothing.
  "canWrite",
  "write",
  "sessions.getValid",
  "readModels.withMetadataBudget",
  "metadata.metadataConsumption",
  "metadata.subjects.get",
  "documents.lockIds",
  "proposals.lockId",
  "proposals.registersCatalog",
  "idempotency.lockOnly",
  "idempotency.getBounded",
]);

/**
 * The policy fixture with an open proposal `proposalId` of `kind` whose submitted revision's
 * text is `yaml`, the services over it, and the approver dana (owner of the team folder).
 * `diagram`: alice's private copy r3 proposed into the shared diagram (`q`, base p8, current).
 * `catalog-entry`: carol's own catalog entry, a new revision k2 proposed on its publication kp.
 */
function world(kind, yaml) {
  const base = retenant(fixture());
  const facts = structuredClone(base.facts);
  let proposalId;
  if (kind === "diagram") {
    proposalId = id("q");
    facts.revisions[id("r3")].yaml = yaml;
  } else {
    proposalId = id("kq2");
    facts.revisions[id("k2")] = {
      ...facts.revisions[id("k1")],
      id: id("k2"),
      yaml,
      reviewBasePublicationId: id("kp"),
    };
    facts.documents.catalog.headRevisionId = id("k2");
    facts.history.catalog = [id("k1"), id("k2")];
    facts.proposals[proposalId] = {
      ...facts.proposals[id("kq")],
      id: proposalId,
      submittedRevisionId: id("k2"),
      status: "submitted",
      expectedPublicationId: id("kp"),
    };
  }
  const p = facts.proposals[proposalId];
  p.version = "3";
  const dana = { ...base.actors.dana, sessionId: randomUUID() };
  const calls = [];
  const tx = double(
    "",
    {
      policyEpoch: 9,
      // A write transaction: its probe answers (a read transaction's throws).
      canWrite: () => true,
      write: () => {},
      sessions: { getValid: async ({ id }) => ({ id, subjectId: dana.id }) },
      readModels: {
        // The budgeted reads, doubled too: the subject read only.
        withMetadataBudget: () =>
          double(
            "metadata",
            {
              metadataConsumption: () => ({ total: 0 }),
              // DG-610: the Public brand check asks where the folder sits; outside Public here.
              folders: { areaSlots: async () => [] },
              subjects: {
                get: async ({ id }) => ({
                  id,
                  tenantId: TENANT,
                  objectId: dana.objectId,
                }),
              },
            },
            calls,
          ),
      },
      documents: { lockIds: async () => {} },
      // DG-610: the Public brand check reads the folder's design system before where the folder
      // sits (a schema without folder slots must not be asked); this folder names none.
      folderDesignSystems: { nearest: async () => new Map() },
      proposals: {
        lockId: async () => {},
        registersCatalog: async () => false,
      },
      designRecords: { packageProposal: async () => false },
      idempotency: {
        lockOnly: async () => {},
        getBounded: async () => ({ record: null, metadataBytes: 0 }),
      },
    },
    calls,
  );
  const profile = {
    content: { version: 1, readVersions: ["1"] },
    catalog: {
      version: 1,
      adapterVersion: "atlas-catalog-v1",
      iconIndexHash: `sha256:${"a".repeat(64)}`,
      iconNames: ["aws/example"],
    },
  };
  const review = createReviewServices({
    store: {
      read: (fn) => fn(tx),
      transaction: (fn) => fn(tx),
    },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader: {
      async load() {
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
    contentCompatibility: { compatibilityProfile: async () => profile.content },
    catalogCompatibility: { compatibilityProfile: async () => profile.catalog },
  });
  const approve = () =>
    review.approve({
      actor: dana,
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
    });
  return { approve, calls };
}

/** The approval's outcome: the error it threw (it never succeeds over this double). */
async function outcome(run) {
  try {
    await run();
  } catch (error) {
    return error;
  }
  assert.fail("the approval succeeded over a transaction double");
}

function assertRefusedBeforeText(error, calls, kind, yaml, bound, label) {
  assert.ok(
    error instanceof StoreError,
    `${label}: ${error?.stack ?? String(error)}`,
  );
  assert.equal(error.code, "invalid-content", label);
  assert.equal(error.yamlLimit, true, label);
  // Exactly the diagnostics a save of the same text gets (DG-64).
  assert.deepEqual(
    error.diagnostics,
    safe.yamlBoundsDiagnostics(kind, yaml),
    label,
  );
  assert.equal(error.diagnostics.length, 1, label);
  assert.equal(error.diagnostics[0].code, "content-unreadable", label);
  assert.equal(safe.yamlWriteProblem(yaml, bound.limits)?.bound, bound.name);
  // Nothing past the authentication, locks and idempotency lookup was touched.
  const past = calls.filter((call) => !BEFORE_TEXT.has(call));
  assert.deepEqual(past, [], `${label}: touched ${past.join(", ")}`);
  // The route answers it as a 422, never a 500.
  assert.equal(writeError(error).status, 422, label);
}

test("an approval of a diagram past a YAML bound is refused before anything else", async () => {
  const { approve, calls } = world("diagram", TOO_DEEP);
  const error = await outcome(approve);
  assertRefusedBeforeText(
    error,
    calls,
    "diagram",
    TOO_DEEP,
    { name: "flowDepth", limits: safe.YAML_WRITE_LIMITS },
    "flow depth 49",
  );
});

test("an approval of a catalog entry with an alias is refused with the catalog's bounds", async () => {
  const { approve, calls } = world("catalog-entry", ALIASED);
  const error = await outcome(approve);
  assertRefusedBeforeText(
    error,
    calls,
    "catalog-entry",
    ALIASED,
    { name: "aliases", limits: safe.YAML_CATALOG_WRITE_LIMITS },
    "catalog alias",
  );
});

test("an in-bound approval goes on past the bound check, as before", async () => {
  for (const [kind, yaml] of [
    ["diagram", PLAIN],
    // The same alias is within a diagram's bounds: the kind's own limits decide.
    ["diagram", ALIASED],
    ["catalog-entry", "format: atlas-catalog-v1\nentries: []\n"],
  ]) {
    const { approve } = world(kind, yaml);
    const error = await outcome(approve);
    const label = `${kind}: ${error?.stack ?? String(error)}`;
    assert.notEqual(error?.yamlLimit, true, label);
    assert.notEqual(error?.code, "invalid-content", label);
    // It stops in the publication core (`publishDocumentProposal`), which an approval reaches
    // only after every check that reads the submitted text (the Public brand check, the project
    // slug, the catalog binding, the drafts published along, a product's defaults): on a member
    // this double does not answer, or on the retained-compatibility check this fixture's catalog
    // entry fails.
    assert.match(error?.stack ?? "", /publishDocumentProposal/, label);
  }
});
