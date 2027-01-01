import { createHash } from "node:crypto";
import { StoreError, withBudget } from "./store-errors.mjs";
import { stackSite } from "./error-chain.mjs";
import { canonicalMetadata, hashMetadata } from "./content-compatibility.mjs";
import { POLICY_ACTIONS, ADMINISTRATION_ACTIONS } from "./policy.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { curatedRootSlot } from "./area-slots.mjs";
import { mayBelong } from "./owned-charts.mjs";

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const FACTS_LIMITS = Object.freeze({
  maxFolderDepth: 64,
  maxClosureDepth: 32,
  maxClosureNodes: 1000,
  maxClosureBytes: 12000000,
});
export const FACTS_READ_BUDGET = Object.freeze({
  nodes: 5000,
  edges: 10000,
  rawBytes: 12000000,
  catalogMetadataBytes: 12000000,
  metadataBytes: 16000000,
  assetBytes: 12000000,
  depth: 32,
  folderMembers: 1000,
  candidates: 100,
  authorityCandidates: 100,
});
const counters = [
  "nodes",
  "edges",
  "rawBytes",
  "catalogMetadataBytes",
  "metadataBytes",
  "assetBytes",
];
const maps = [
  "subjects",
  "folders",
  "grants",
  "documents",
  "revisions",
  "publications",
  "proposals",
  "assets",
  // DG-301: each loaded document's own grants (single-asset sharing).
  "assetGrants",
];
export function factFailure(code = "policy-unavailable") {
  const error = new StoreError(code);
  // The request-failed log's frame is then the failing check, not this helper.
  Error.captureStackTrace?.(error, factFailure);
  throw error;
}
export function closedInput(value, keys) {
  if (
    !value ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).some(
      (k) =>
        typeof k !== "string" ||
        !keys.includes(k) ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), "value"),
    )
  )
    factFailure("invalid-input");
  return value;
}
export function requireUuid(value) {
  if (typeof value !== "string" || !uuidPattern.test(value))
    factFailure("invalid-input");
  return value;
}
function amount(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return BigInt(value);
  if (typeof value === "string" && /^(0|[1-9][0-9]{0,18})$/.test(value))
    return BigInt(value);
  factFailure("invalid-input");
}
export function normalizeFactsConfig(
  {
    tenantId,
    limits = FACTS_LIMITS,
    readBudget = FACTS_READ_BUDGET,
    sharedReads = false,
    treeCache = null,
  },
  // DG-332: a facts load's `folderMembers` is what its request has left,
  // which earlier loads may have spent exactly (0): the folders they
  // charged cost nothing again, so a load reading only those still loads.
  // A configured budget stays at least 1.
  { remainder = false } = {},
) {
  requireUuid(tenantId);
  if (typeof sharedReads !== "boolean") factFailure("invalid-input");
  if (
    treeCache !== null &&
    (typeof treeCache?.tree !== "function" ||
      typeof treeCache?.storeTree !== "function" ||
      !Number.isSafeInteger(treeCache?.maxFolders))
  )
    factFailure("invalid-input");
  closedInput(limits, Object.keys(FACTS_LIMITS));
  for (const [k, max] of Object.entries({
    maxFolderDepth: 256,
    maxClosureDepth: 128,
    maxClosureNodes: 10000,
    maxClosureBytes: 1073741824,
  }))
    if (!Number.isSafeInteger(limits[k]) || limits[k] < 1 || limits[k] > max)
      factFailure("invalid-input");
  closedInput(readBudget, Object.keys(FACTS_READ_BUDGET));
  const budget = Object.fromEntries(
    [...counters, "depth"].map((k) => [k, amount(readBudget[k])]),
  );
  for (const k of ["folderMembers", "candidates", "authorityCandidates"])
    if (
      !Number.isSafeInteger(readBudget[k]) ||
      readBudget[k] < (remainder && k === "folderMembers" ? 0 : 1) ||
      readBudget[k] > (k === "folderMembers" ? 10000 : 100)
    )
      factFailure("invalid-input");
  for (const [key, max] of Object.entries({
    nodes: 10000,
    edges: 100000,
    rawBytes: 1073741824,
    catalogMetadataBytes: 1073741824,
    metadataBytes: 1073741824,
    assetBytes: 1073741824,
    depth: 128,
  }))
    if (budget[key] > BigInt(max)) factFailure("invalid-input");
  return {
    tenantId,
    limits: { ...limits },
    readBudget: { ...readBudget },
    budget,
    sharedReads,
    treeCache,
  };
}
export function registrationNamespace(slots) {
  return {
    version: 1,
    complete: true,
    generation: `sha256:${hashMetadata([...slots].sort((a, b) => canonicalMetadata(a.descriptor).localeCompare(canonicalMetadata(b.descriptor))))}`,
    slots: slots.map(({ descriptor, documentId }) => ({
      descriptor: { ...descriptor },
      documentId,
    })),
  };
}
const administratorKeys = [
  "tenantId",
  "subjectId",
  "objectId",
  "identityVersion",
  "administrator",
  "complete",
  "source",
  "verifiedAt",
  "expiresAt",
];
/**
 * G-RESTRICTED-ADMIN seam: evidence that the authenticated actor belongs to
 * the named company administrator group. The concrete group waits on
 * G-IDENTITY; without a valid group object ID nobody is an administrator.
 * Membership is read only from the actor's server-verified directory group
 * evidence (the same evidence that resolves group grants), never from a
 * title, `deploymentRole`, header, request body or configuration flag. Any
 * doubt returns null. A later identity slice may replace this with another
 * check that returns the same evidence shape.
 */
export function createGroupAdministratorEvidence({
  tenantId,
  groupObjectId = null,
} = {}) {
  const configured =
    typeof tenantId === "string" &&
    uuidPattern.test(tenantId) &&
    typeof groupObjectId === "string" &&
    uuidPattern.test(groupObjectId);
  return Object.freeze({
    configured,
    // The configured group, so administration can tell from stored session
    // evidence whether a colleague was last seen in it. Null when absent.
    groupObjectId: configured ? groupObjectId : null,
    async check({ actor, now } = {}) {
      if (
        !configured ||
        !actor ||
        actor.tenantId !== tenantId ||
        !uuidPattern.test(actor.id ?? "") ||
        !uuidPattern.test(actor.objectId ?? "") ||
        actor.eligible !== true ||
        actor.complete !== true ||
        actor.revoked === true ||
        typeof actor.identityVersion !== "string" ||
        !Array.isArray(actor.groupIds) ||
        !Number.isFinite(now) ||
        !Number.isFinite(actor.verifiedAt) ||
        !Number.isFinite(actor.expiresAt) ||
        actor.verifiedAt > now ||
        now >= actor.expiresAt ||
        !actor.groupIds.includes(groupObjectId)
      )
        return null;
      return {
        tenantId,
        subjectId: actor.id,
        objectId: actor.objectId,
        identityVersion: actor.identityVersion,
        administrator: true,
        complete: true,
        source: "administrator-group",
        verifiedAt: actor.verifiedAt,
        expiresAt: actor.expiresAt,
      };
    },
  });
}
/**
 * Whether loaded folder facts reach a curated area: Public (DG-126), since
 * DG-299 the Catalog, or since DG-320 the Design area: a folder carrying the
 * `public-root`, `catalog-root` or `design-root` slot, or a restricted
 * boundary whose tree root does (`facts.publicAreas`).
 * Services bind administrator evidence for any action on such facts, so the
 * policy's curated-area rule can recognise an administrator; everyone else
 * owns there only through a co-owner grant on an ordinary folder.
 */
export function touchesPublicArea(facts) {
  return (
    Object.values(facts?.folders ?? {}).some((f) => curatedRootSlot(f?.slot)) ||
    Object.values(facts?.publicAreas ?? {}).some((v) => v === true)
  );
}
/**
 * Attaches checked administrator evidence to a transaction-bound fact
 * snapshot: for root bootstrap and orphan-owner recovery, and for any action
 * whose facts reach the Public area. Only the known evidence fields are
 * copied; the policy evaluator validates their binding to the actor and
 * their freshness. Absent evidence keeps the administrator gate closed.
 */
export function bindAdministratorEvidence(facts, { action, evidence }) {
  if (
    !["folder.create", "recovery.reassign"].includes(action) &&
    !touchesPublicArea(facts)
  )
    factFailure("invalid-input");
  if (
    evidence &&
    typeof evidence === "object" &&
    Object.getPrototypeOf(evidence) === Object.prototype
  )
    facts.administrator = Object.freeze(
      Object.fromEntries(administratorKeys.map((k) => [k, evidence[k]])),
    );
  return facts;
}
/** Actor evidence an administrator check requires to be current at `now`. */
function currentActor(actor, now, tenantId) {
  return Boolean(
    actor &&
    typeof tenantId === "string" &&
    uuidPattern.test(tenantId) &&
    actor.tenantId === tenantId &&
    uuidPattern.test(actor.id ?? "") &&
    uuidPattern.test(actor.objectId ?? "") &&
    actor.eligible === true &&
    actor.complete === true &&
    actor.revoked !== true &&
    typeof actor.identityVersion === "string" &&
    Array.isArray(actor.groupIds) &&
    Number.isFinite(now) &&
    Number.isFinite(actor.verifiedAt) &&
    Number.isFinite(actor.expiresAt) &&
    actor.verifiedAt <= now &&
    now < actor.expiresAt,
  );
}
/**
 * Administrator authority (owner decision 2026-10-04). An administrator is a
 * member of the configured company administrator group (the
 * G-RESTRICTED-ADMIN seam above, still nobody while no group is configured)
 * or holds an active Atlas administrator grant. The grant and the suspension
 * state are read from the actor's own subject row inside the caller's
 * transaction (`tx.subjects.get`), so they are as current as the policy
 * decision that uses them. A suspended person is never an administrator.
 *
 * `evidence(tx,{actor,now})` returns the evidence shape the policy binds
 * (`source` `administrator-group` or `atlas-grant`) or null. Group seam
 * failures count as "not via the group"; store failures propagate. It reads
 * no folder, document or other content and grants none.
 */
export function createAdministratorAuthority({ tenantId, groupEvidence } = {}) {
  const group = groupEvidence ?? createGroupAdministratorEvidence({ tenantId });
  const groupConfigured = group?.configured === true;
  const groupObjectId =
    groupConfigured &&
    typeof group.groupObjectId === "string" &&
    uuidPattern.test(group.groupObjectId)
      ? group.groupObjectId
      : null;
  return Object.freeze({
    groupConfigured,
    groupObjectId,
    async evidence(tx, { actor, now } = {}) {
      if (!currentActor(actor, now, tenantId)) return null;
      let subject;
      try {
        subject = await tx.subjects.get(actor.id);
      } catch (error) {
        if (error?.code === "not-found") return null;
        throw error;
      }
      if (
        !subject ||
        subject.id !== actor.id ||
        subject.tenantId !== tenantId ||
        subject.objectId !== actor.objectId ||
        subject.suspendedAt != null
      )
        return null;
      let viaGroup = null;
      try {
        viaGroup = (await group?.check?.({ actor, now })) ?? null;
      } catch {
        viaGroup = null;
      }
      if (viaGroup) return viaGroup;
      if (subject.atlasAdministrator !== true) return null;
      return Object.freeze({
        tenantId,
        subjectId: actor.id,
        objectId: actor.objectId,
        identityVersion: actor.identityVersion,
        administrator: true,
        complete: true,
        source: "atlas-grant",
        verifiedAt: actor.verifiedAt,
        expiresAt: actor.expiresAt,
      });
    },
  });
}
/**
 * Transaction-bound facts for `evaluateAdministration`: the persisted actor
 * with the session's identity evidence, the actor's administrator evidence
 * from `authority`, and, only when that evidence exists, the stored
 * administration record of the target subject (`subjectId`) and, for
 * `countAdministrators`, the number of other effective Atlas
 * administrators. A non-administrator learns nothing about any target.
 * Never loads folders, documents or other content.
 */
export async function loadAdministrationFacts(
  tx,
  {
    tenantId,
    actor,
    now,
    action,
    authority,
    readBudget,
    subjectId = null,
    countAdministrators = false,
  },
) {
  if (
    !ADMINISTRATION_ACTIONS.includes(action) ||
    !Number.isFinite(now) ||
    actor?.tenantId !== tenantId
  )
    factFailure("authentication-required");
  const reads = tx.readModels.withMetadataBudget({
    maxBytes: String(readBudget.metadataBytes),
  });
  const persisted = await reads.subjects.get({
    tenantId,
    id: requireUuid(actor.id),
  });
  if (persisted.id !== actor.id || persisted.objectId !== actor.objectId)
    factFailure("authentication-required");
  const facts = {
    tenantId,
    policyVersion: String(tx.policyEpoch),
    complete: { subjects: true, administration: true },
    subjects: Object.assign(Object.create(null), {
      [actor.id]: {
        id: persisted.id,
        tenantId: persisted.tenantId,
        objectId: persisted.objectId,
        displayName: persisted.displayName,
        ...actor,
      },
    }),
    administration: {
      groupConfigured: authority.groupConfigured === true,
      target: null,
      remainingAdministrators: null,
    },
  };
  if (!/^(0|[1-9][0-9]*)$/.test(facts.policyVersion)) factFailure();
  const evidence = await authority.evidence(tx, { actor, now });
  if (!evidence) return facts;
  facts.administrator = Object.freeze(
    Object.fromEntries(administratorKeys.map((k) => [k, evidence[k]])),
  );
  if (subjectId !== null) {
    const target = await tx.administration.user({
      tenantId,
      id: requireUuid(subjectId),
      adminGroupId: authority.groupObjectId,
      now: new Date(now),
    });
    facts.administration.target = target && {
      id: target.id,
      tenantId: target.tenantId,
      status: target.suspendedAt === null ? "active" : "suspended",
      eligibility: target.eligibility,
      administrator: {
        group: target.groupMember,
        atlas: target.atlasAdministrator,
      },
      // DG-130: whether the person holds an active invitation.
      invited: target.invitation != null,
    };
    if (target && countAdministrators)
      facts.administration.remainingAdministrators =
        await tx.administration.countAtlasAdministrators({
          tenantId,
          excludeId: target.id,
        });
  }
  return facts;
}
/**
 * DG-137 (D9): the pins of revision `r` the facts loader walks as closure. A
 * kind whose pins are followed references (a document, `follows`) walks none
 * of its `dependencies`: no part is loaded, each is checked for its reader
 * when the reference is resolved, so a part that is unreadable, trashed or
 * over budget never fails a read. Its catalog snapshot sources stay closure,
 * as policy `traverse`, the review closure and the read models walk them.
 */
export function closurePins(r, follows) {
  return [
    ...(follows ? [] : r.dependencies),
    ...r.catalogSnapshots.flatMap((s) => s.sources),
  ];
}
/**
 * Complete maps describe only the requested structure. `sharedReads: true`
 * lets the loads of one transaction answer a folder, subject or root author
 * another load has already read, still charged to each load's budget; a
 * write transaction drops those answers whenever it writes (DG-337,
 * read-models `sharedSeen`). The only cross-transaction cache is the
 * folder tree's access shape (`role-map-cache.mjs`), keyed by the policy
 * epoch every change to it advances.
 *
 * DG-332: a folder's owners and grants are charged to the folder-member
 * budget once per transaction, at the most members it was seen with: the
 * loads of one request share its transaction, so a Public chain loaded for
 * several items (production 2026-11-07: every Public head named many parts
 * in the same folders) no longer exhausts a budget that only its distinct
 * folders should spend. A load records its folders for the transaction
 * only when it succeeds, so a refused or failed load charges nothing.
 */
const chargedFolderMembers = new WeakMap();
function chargedFolders(tx) {
  let charged = chargedFolderMembers.get(tx);
  if (!charged) {
    charged = { byFolder: new Map(), total: 0 };
    chargedFolderMembers.set(tx, charged);
  }
  return charged;
}
/** DG-332: the folder members this transaction's facts loads charged. */
export const transactionFolderMembers = (tx) =>
  chargedFolderMembers.get(tx)?.total ?? 0;
/**
 * DG-543: a whiteboard merged into another goes to the Trash, but the documents and stories
 * that pinned one of its publications keep that exact version ("historical pins stay exact").
 * So the one publication a `publication.read` names, or that a read in its view names, is
 * decided as if its board were out of the Trash when a done merge retired that board. Nothing
 * else about a retired board changes: its head, its other actions and every list still see it
 * in the Trash.
 */
async function mergedPublication(tx, facts, action, resource, operation) {
  const publicationId = namedPublication(action, resource, operation);
  if (publicationId === null || !tx.whiteboardMerges) return;
  const documentId = facts.publications?.[publicationId]?.documentId,
    board = documentId ? facts.documents?.[documentId] : null;
  if (!board || board.deletedAt == null || board.kind !== "whiteboard") return;
  if (!(await tx.whiteboardMerges.retiredInto(documentId))) return;
  facts.documents = {
    ...facts.documents,
    [documentId]: { ...board, deletedAt: null },
  };
}

/** DG-543: the one publication a load reads (see `mergedPublication`), or null. */
function namedPublication(action, resource, operation) {
  return action === "publication.read" && resource?.kind === "publication"
    ? resource.id
    : operation.view === "publication"
      ? (operation.publicationId ?? null)
      : null;
}

export function createFactsLoader(config) {
  const settings = normalizeFactsConfig(config, { remainder: true });
  return {
    async load(tx, input) {
      closedInput(input, [
        "actor",
        "action",
        "resource",
        "operation",
        "now",
        "assignmentEvidence",
      ]);
      const { actor, action, resource, now, assignmentEvidence } = input,
        operation = input.operation ?? {};
      closedInput(operation, [
        "view",
        "publicationId",
        "proposalId",
        "compareRevisionId",
        "render",
        "visibleParent",
        "ownerId",
        "ownerIds",
        "grants",
        "accessMode",
        // folder.create of a fixed area folder: a Public child or a Personal
        // root's Diagrams/Components (DG-126).
        "slot",
        "movePhase",
        "destinationFolderId",
        "preview",
        "acknowledgeExposure",
        // proposal.read narrowed to current reviewers (view=reviewable).
        "reviewer",
        // DG-301: document.write of a rename (an asset's Co-owner, not its
        // Contributor, renames).
        "rename",
        // DG-301: a render read that marks parts the reader cannot read as
        // not available instead of failing (history.read, asset.read).
        "partial",
        // DG-590: a read that answers a title and a place only (policy.mjs
        // `formText`). Server code sets it, never a request.
        "identityOnly",
      ]);
      if (
        !POLICY_ACTIONS.includes(action) ||
        !Number.isFinite(now) ||
        actor?.tenantId !== settings.tenantId
      )
        factFailure("authentication-required");
      const budget = { ...settings.budget },
        consumed = Object.fromEntries(counters.map((k) => [k, 0n]));
      let headerCharged = 0n,
        maxDepth = 0,
        folderMembers = 0;
      // DG-332: what this transaction's earlier loads charged (`charged`)
      // and what this load charged so far (`pending`, folder id to members,
      // `folderMembers` in all), recorded for the transaction only when this
      // load succeeds. A walk may read both again (`charged.total` plus
      // `folderMembers`) on top of what this load may still charge (the
      // configured remainder less `folderMembers`): the repository's bound is
      // their sum. Only members not yet charged count below. The bound is at
      // least 1 (the repository's least): with nothing left and nothing
      // charged, the first uncharged member is refused below.
      const charged = chargedFolders(tx),
        pending = new Map();
      const walkMembers = () =>
        Math.max(
          1,
          Math.min(10000, settings.readBudget.folderMembers + charged.total),
        );
      // A load only reads, so its read models may answer a repeated folder
      // or subject without re-reading it (still charged).
      const reads = tx.readModels.withMetadataBudget({
        maxBytes: budget.metadataBytes.toString(),
        repeatable: true,
        ...(settings.sharedReads ? { shared: true } : {}),
      });
      // DG-337: the tree's access shape of this policy epoch, cached across
      // requests (`role-map-cache.mjs`), answers this transaction's
      // ancestry and area walks; a tenant past the cache's `maxFolders`, or a
      // write transaction that has written (DG-584: one that has not uses
      // the cache, `accessTree`), walks as before.
      if (
        settings.treeCache &&
        settings.sharedReads &&
        typeof reads.folders?.accessTree === "function"
      )
        await reads.folders.accessTree({
          tenantId: settings.tenantId,
          maxFolders: settings.treeCache.maxFolders,
          cache: settings.treeCache,
        });
      const facts = {
        tenantId: settings.tenantId,
        policyVersion: String(tx.policyEpoch),
        limits: { ...settings.limits },
        complete: Object.fromEntries(maps.map((k) => [k, true])),
        ...Object.fromEntries(maps.map((k) => [k, Object.create(null)])),
      };
      if (!/^(0|[1-9][0-9]*)$/.test(facts.policyVersion)) factFailure();
      const renderingGroups = new Map();
      const seenHeaders = new Set(),
        active = new Set(),
        expanded = new Set(),
        // (image, revision) links this load has read into `facts.assets`.
        assetLinks = new Set();
      const chargeHeaders = () => {
        const n = BigInt(reads.metadataConsumption().headers),
          delta = n - headerCharged;
        if (delta < 0n || delta > budget.metadataBytes)
          factFailure("read-budget-exceeded");
        budget.metadataBytes -= delta;
        consumed.metadataBytes += delta;
        headerCharged = n;
      };
      const header = async (key, fn) => {
        if (!seenHeaders.has(key)) {
          if (seenHeaders.size >= settings.readBudget.nodes)
            factFailure("read-budget-exceeded");
          seenHeaders.add(key);
          const r = await fn();
          chargeHeaders();
          return r;
        }
      };
      const trustedAssignments = new Map();
      function subject(s) {
        if (
          !s ||
          s.tenantId !== facts.tenantId ||
          !uuidPattern.test(s.id ?? "") ||
          !uuidPattern.test(s.objectId ?? "")
        )
          factFailure();
        const prior = facts.subjects[s.id];
        if (prior && prior.objectId !== s.objectId) factFailure();
        facts.subjects[s.id] = {
          id: s.id,
          tenantId: s.tenantId,
          objectId: s.objectId,
          displayName: s.displayName,
          ...(s.id === actor.id ? actor : trustedAssignments.get(s.id)),
        };
      }
      const persistedActor = await reads.subjects.get({
        tenantId: facts.tenantId,
        id: requireUuid(actor.id),
      });
      chargeHeaders();
      if (
        persistedActor.id !== actor.id ||
        persistedActor.objectId !== actor.objectId
      )
        factFailure("authentication-required");
      subject(persistedActor);
      // Only trusted mutation preparation may supply directory evidence; display mappings
      // are persisted first. Directory evidence never supplies an authenticating session.
      if (assignmentEvidence !== undefined) {
        if (
          ![
            "folder.create",
            "folder.manage",
            "document.owner.manage",
            "recovery.reassign",
          ].includes(action)
        )
          factFailure("invalid-input");
        closedInput(assignmentEvidence, Object.keys(assignmentEvidence));
        for (const [id, e] of Object.entries(assignmentEvidence)) {
          const s = await reads.subjects.get({
            tenantId: facts.tenantId,
            id: requireUuid(id),
          });
          chargeHeaders();
          subject(s);
          if (
            !e ||
            s.id !== id ||
            (e.id !== undefined && e.id !== id) ||
            e.tenantId !== facts.tenantId ||
            e.objectId !== s.objectId
          )
            factFailure();
          // Keep directory evidence separate from display normalization. Every
          // reuse still validates the exact persisted tenant/object mapping.
          if (id !== actor.id)
            trustedAssignments.set(
              id,
              Object.fromEntries(
                [
                  "eligible",
                  "complete",
                  "groupIds",
                  "verifiedAt",
                  "expiresAt",
                  "identityVersion",
                  "revoked",
                  // Stored Atlas suspension (schema 9): recovery treats an
                  // explicit owner suspended by another administrator as
                  // ineligible; `suspendedBy` names who suspended them.
                  "suspended",
                  "suspendedBy",
                ].map((key) => [key, e[key]]),
              ),
            );
          subject(s);
        }
      }
      // Production 2026-11-07 (every Public head refused for folder
      // members): a folder-member refusal carries what this load had read
      // and which facts step asked, as counts only.
      function folderBudget(error) {
        if (error?.code !== "read-budget-exceeded") return error;
        const loaded = Object.values(facts.folders);
        withBudget(error, {
          limit: settings.readBudget.folderMembers,
          charged: folderMembers,
          // DG-332: what this transaction's loads charged in all.
          transactionCharged: charged.total,
          folders: loaded.length,
          personalFolders: loaded.filter((f) => f.personalOwnerId).length,
          largestFolder: Math.max(
            0,
            ...loaded.map((f) => f.ownerIds.length + facts.grants[f.id].length),
          ),
          documents: Object.keys(facts.documents).length,
          revisions: Object.keys(facts.revisions).length,
          publications: Object.keys(facts.publications).length,
        });
        const here = {};
        Error.captureStackTrace?.(here, folderBudget);
        const site = stackSite(here, "facts.mjs", ["folders", "doc"]);
        if (site && Object.isExtensible(error) && !Object.hasOwn(error, "site"))
          Object.defineProperty(error, "site", { value: site });
        return error;
      }
      /** A folder's row, owners and grants become facts, once, and count toward the budget. */
      function keepFolder(f) {
        if (facts.folders[f.id]) return;
        const members = f.owners.length + f.grants.length,
          before = charged.byFolder.get(f.id) ?? 0;
        if (members > before) {
          folderMembers += members - before;
          if (folderMembers > settings.readBudget.folderMembers)
            throw folderBudget(
              withBudget(new StoreError("read-budget-exceeded"), {}),
            );
          pending.set(f.id, members);
        }
        f.owners.forEach(subject);
        facts.folders[f.id] = {
          id: f.id,
          tenantId: facts.tenantId,
          parentId: f.parentId,
          accessMode: f.accessMode,
          ownerIds: [...f.ownerIds],
          personalOwnerId: f.personalOwnerId ?? null,
          name: f.name,
          slot: f.slot ?? null,
          policyRevision: String(f.policyRevision),
          version: String(f.version),
          createdAt: f.createdAt,
          updatedAt: f.updatedAt,
          // GitHub #16: in the Trash since `deletedAt`, with the Trash
          // entry (the folder deleted) `deletedRootId`.
          deletedAt: f.deletedAt ?? null,
          deletedRootId: f.deletedRootId ?? null,
          deletedBy: f.deletedBy ?? null,
        };
        facts.grants[f.id] = f.grants.map((g) => ({
          id: g.id,
          role: g.role,
          principal: {
            tenantId: g.tenantId,
            type: g.principalType,
            objectId: g.objectId,
          },
          // DG-320: the Design area's provisioning grant (migration
          // 081) names no design owner; only a marked grant says so.
          ...(g.provisioned === true && { provisioned: true }),
        }));
      }
      /**
       * The subfolders in the Trash of the folder being moved, parents first, each read by itself:
       * the folders above it are loaded, and one below the depth limit must not stop the move.
       * Whose access can be told there is the policy's decision. They lie in the same tree, so a
       * restricted one lies in the area of the moved folder.
       */
      async function trashedFolders(ids, movedId) {
        let top = facts.folders[movedId];
        while (top.accessMode !== "restricted" && top.parentId !== null)
          top = facts.folders[top.parentId];
        const curated =
          top.parentId === null
            ? curatedRootSlot(top.slot)
            : facts.publicAreas[top.id];
        for (const id of ids) {
          let f;
          try {
            f = await reads.folders.getWithOwnersAndGrants({
              tenantId: facts.tenantId,
              id,
              maxMembers: walkMembers(),
            });
          } catch (error) {
            throw folderBudget(error);
          }
          chargeHeaders();
          if (!facts.folders[f.parentId]) factFailure();
          keepFolder(f);
          if (f.accessMode !== "restricted") continue;
          facts.publicAreas[id] = curated;
          facts.personalAreas[id] = facts.personalAreas[movedId];
        }
      }
      async function folders(id) {
        if (facts.folders[id]) return;
        let result;
        try {
          result = await reads.folders.readAncestry({
            tenantId: facts.tenantId,
            id: requireUuid(id),
            maxDepth: settings.limits.maxFolderDepth - 1,
            maxNodes: settings.limits.maxFolderDepth,
            maxMembers: walkMembers(),
          });
        } catch (error) {
          throw folderBudget(error);
        }
        chargeHeaders();
        if (result.complete !== true) factFailure();
        result.items.forEach(keepFolder);
        await publicArea(id);
      }
      // Whether the restricted boundary of the tree containing `id` lies in
      // a curated area, i.e. the tree's root carries the `public-root` slot
      // (DG-126) or the `catalog-root` slot (DG-299). A boundary that is a root answers from its own slot in the
      // policy; a restricted folder below a root needs the trusted hierarchy
      // walked up to that root, recorded as `facts.publicAreas[boundaryId]`.
      // Every folder of one ancestry shares its boundary, so one walk per
      // load suffices. It also records the boundary's Personal owner.
      async function publicArea(id) {
        facts.complete.publicAreas = true;
        facts.publicAreas ??= Object.create(null);
        let boundary = facts.folders[id];
        for (
          let depth = 0;
          boundary &&
          boundary.accessMode !== "restricted" &&
          boundary.parentId !== null;
          depth++
        ) {
          if (depth >= settings.limits.maxFolderDepth) factFailure();
          boundary = facts.folders[boundary.parentId];
        }
        if (!boundary) factFailure();
        if (
          boundary.parentId === null ||
          Object.hasOwn(facts.publicAreas, boundary.id)
        )
          return;
        const root = await reads.folders.areaRoot({
          tenantId: facts.tenantId,
          id: boundary.id,
          maxDepth: settings.limits.maxFolderDepth - 1,
        });
        chargeHeaders();
        facts.publicAreas[boundary.id] = curatedRootSlot(root.slot);
        // The same walk tells whether the boundary lies in a Personal area,
        // where a reader reads shared drafts (owner decision 2026-10-24).
        const owner = root.personalOwnerId ?? null;
        if (owner !== null && !uuidPattern.test(owner)) factFailure();
        facts.complete.personalAreas = true;
        facts.personalAreas ??= Object.create(null);
        facts.personalAreas[boundary.id] = owner;
      }
      // Personal owner of the tree containing `id` (null for a team tree).
      async function personalArea(id) {
        facts.complete.personalAreas = true;
        facts.personalAreas ??= Object.create(null);
        if (Object.hasOwn(facts.personalAreas, id)) return;
        const owner = await reads.folders.personalArea({
          tenantId: facts.tenantId,
          id: requireUuid(id),
          maxDepth: settings.limits.maxFolderDepth - 1,
        });
        chargeHeaders();
        if (owner !== null && !uuidPattern.test(owner)) factFailure();
        facts.personalAreas[id] = owner;
      }
      async function doc(id) {
        requireUuid(id);
        if (facts.documents[id]) return facts.documents[id];
        const d = await header(`d:${id}`, () =>
          (async () => {
            try {
              return await reads.documents.getProjectionRecord({
                tenantId: facts.tenantId,
                id,
              });
            } catch (e) {
              if (
                e.code !== "not-found" ||
                (![
                  "document.deleted.read",
                  "document.restore",
                  "resource.move",
                ].includes(action) &&
                  // DG-543: a load that reads one publication also reads a board a merge
                  // retired; it is decided as in the Trash unless `mergedPublication` lifts
                  // it for that publication alone.
                  !(
                    namedPublication(action, resource, operation) !== null &&
                    (await tx.whiteboardMerges?.retiredInto(id))
                  ))
              )
                throw e;
              return reads.documents.getDeletedProjectionRecord({
                tenantId: facts.tenantId,
                id,
              });
            }
          })(),
        );
        subject(d.owner);
        subject(d.author);
        facts.documents[id] = {
          id: d.id,
          tenantId: facts.tenantId,
          folderId: d.folderId,
          title: d.title,
          kind: d.kind,
          visibility: d.visibility,
          ownerId: d.ownerId,
          authorId: d.authorId,
          headRevisionId: d.headRevisionId,
          publicationId: d.publicationId,
          lineage: d.lineage,
          // The document a folder proposal's approval created from this
          // one (DG-128), or null.
          publishedAs: d.publishedAs ?? null,
          // DG-574: the document, story or whiteboard a chart belongs to.
          parentDocumentId: d.parentDocumentId ?? null,
          catalogSource: d.catalogSource,
          deletedAt: d.deletedAt,
          version: String(d.version),
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        };
        // DG-301: the document's own grants. A read model without them (an
        // older test double) gives none: an asset grant only ever adds
        // access, so a missing list can never widen a decision.
        const own = Array.isArray(d.assetGrants) ? d.assetGrants : [];
        if (own.length > settings.readBudget.folderMembers)
          factFailure("read-budget-exceeded");
        facts.assetGrants[id] = own.map((g) => ({
          id: g.id,
          role: g.role,
          principal: {
            tenantId: g.tenantId,
            type: g.principalType,
            objectId: g.objectId,
          },
        }));
        await folders(d.folderId);
        // DG-574: an owned chart is decided as its parent, one level up.
        if (facts.documents[id].parentDocumentId !== null)
          await doc(facts.documents[id].parentDocumentId);
        return facts.documents[id];
      }
      // DG-344: a load of a proposal or a publication reads the documents
      // its header names (and their head revisions' closure) as one set
      // (`documents.prefetchRecords`, a set of up to three), once per load,
      // as a document load does for its document: the reads below are
      // answered from it exactly as their one-by-one statements would
      // answer, and anything it did not read is read on its own (the
      // write statement budget suite compares the two). Only the entry
      // resource's header does; a nested publication or proposal reads as
      // before. Without the set read (`perItemStore`) nothing changes.
      let entrySet =
        settings.sharedReads &&
        typeof reads.documents?.prefetchRecords === "function" &&
        (resource?.kind === "proposal" || resource?.kind === "publication");
      async function entryDocuments(ids) {
        if (!entrySet) return;
        entrySet = false;
        const wanted = [
          ...new Set(ids.filter((id) => id !== null && id !== undefined)),
        ].filter((id) => !facts.documents[requireUuid(id)]);
        if (wanted.length)
          await reads.documents.prefetchRecords({
            tenantId: facts.tenantId,
            ids: wanted,
            budget: Object.fromEntries(
              counters.map((k) => [k, settings.budget[k].toString()]),
            ),
          });
      }
      async function pub(id, depth = 0, full = true, renderScope = null) {
        requireUuid(id);
        let p = facts.publications[id];
        if (!p) {
          p = await header(`p:${id}`, () =>
            reads.publications.getProjectionRecord({
              tenantId: facts.tenantId,
              id,
            }),
          );
          subject(p.author);
          subject(p.approver);
          facts.publications[id] = { ...p, tenantId: facts.tenantId };
          await entryDocuments([p.documentId, p.revisionDocumentId]);
          await doc(p.documentId);
          await doc(p.revisionDocumentId);
          await proposal(p.proposalId, depth, false);
        }
        if (full)
          await rev(p.revisionDocumentId, p.revisionId, depth, renderScope);
        return facts.publications[id];
      }
      async function proposal(id, depth = 0, full = true, render = false) {
        requireUuid(id);
        let p = facts.proposals[id];
        if (!p) {
          p = await header(`q:${id}`, () =>
            reads.proposals.getProjectionRecord({
              tenantId: facts.tenantId,
              id,
            }),
          );
          subject(p.author);
          if (p.decisionActor) subject(p.decisionActor);
          facts.proposals[id] = { ...p, tenantId: facts.tenantId };
          await entryDocuments([
            p.targetDocumentId,
            p.submittedDocumentId,
            p.createdDocumentId,
          ]);
          if (p.targetDocumentId !== null) {
            await doc(p.targetDocumentId);
            await doc(p.submittedDocumentId);
          } else if (p.createdDocumentId !== null)
            // A folder proposal's publication (DG-128) needs only the
            // document its approval created; the submitted document and
            // the target folder load with the full proposal.
            await doc(p.createdDocumentId);
          // A decided proposal's base is needed only as a publication of the
          // same document, which its record says
          // (`expectedPublicationDocumentId`): the publications before it are
          // not read, whatever their number (DG-573).
          if (
            p.expectedPublicationId !== null &&
            p.expectedPublicationDocumentId === undefined
          )
            await pub(p.expectedPublicationId, depth, false);
        }
        if (full && p.targetFolderId !== null) {
          await doc(p.submittedDocumentId);
          // An empty folder may have been deleted since submission: the
          // policy then sees the target folder as missing.
          try {
            await folders(p.targetFolderId);
          } catch (e) {
            if (e?.code !== "not-found") throw e;
          }
        }
        if (full) {
          // DG-547: a theme package is reviewed by whoever may approve every member it changes.
          for (const folderId of p.memberFolderIds ?? [])
            await folders(folderId);
          await rev(
            p.submittedDocumentId,
            p.submittedRevisionId,
            depth,
            render ? `proposal:${id}` : null,
          );
          if (p.expectedPublicationId !== null)
            await pub(
              p.expectedPublicationId,
              depth,
              true,
              render ? `publication:${p.expectedPublicationId}` : null,
            );
        }
        return facts.proposals[id];
      }
      /**
       * DG-573: the first release of the run a copy's source ends in
       * (`publications.sourceRun`), recorded for the policy as
       * `facts.sourceRuns[sourcePublicationId]`, or null: the source is read
       * and decided one release at a time, up to the depth limit. Only for a
       * kind whose revisions name nothing else (asset-kinds.mjs,
       * `references: "none"`): nothing is passed over but the releases.
       */
      async function firstRelease(documentId, lineage) {
        if (
          typeof reads.publications.sourceRun !== "function" ||
          assetKind(facts.documents[documentId].kind)?.references !== "none"
        )
          return null;
        const run = await reads.publications.sourceRun({
          tenantId: facts.tenantId,
          documentId: lineage.sourceDocumentId,
          publicationId: lineage.sourcePublicationId,
          revisionId: lineage.sourceRevisionId,
          maxReleases: 10000,
        });
        chargeHeaders();
        if (run === null) return null;
        facts.sourceRuns ??= Object.create(null);
        facts.sourceRuns[lineage.sourcePublicationId] = {
          documentId: lineage.sourceDocumentId,
          revisionId: lineage.sourceRevisionId,
          publicationId: requireUuid(run.publicationId),
        };
        return run.publicationId;
      }
      const ownedMediaBytes = (documentId) =>
        assetKind(facts.documents[documentId].kind)?.ownedMediaBytes ?? null;
      // `selected`: the caller chose this revision ID (the request's revision
      // or compare base), so a revision of another document is an ordinary
      // missing resource. For IDs read from stored records (pins, lineage,
      // heads) the same mismatch is an integrity failure.
      async function rev(
        documentId,
        revisionId,
        depth = 0,
        renderScope = null,
        selected = false,
      ) {
        if (
          depth > settings.limits.maxClosureDepth ||
          BigInt(depth) > settings.budget.depth
        )
          factFailure("read-budget-exceeded");
        maxDepth = Math.max(maxDepth, depth);
        requireUuid(revisionId);
        await doc(documentId);
        const key = JSON.stringify([documentId, revisionId]);
        if (active.has(key)) factFailure("dependency-denied");
        let group;
        if (renderScope !== null) {
          group = renderingGroups.get(renderScope);
          if (!group) {
            group = {
              seen: new Set(),
              catalog: new Set(),
              assets: new Set(),
              references: new Set(),
            };
            renderingGroups.set(renderScope, group);
          }
          if (group.seen.has(key) && expanded.has(key))
            return facts.revisions[revisionId];
          if (!group.seen.has(key)) {
            if (group.seen.size >= 100) factFailure("read-budget-exceeded");
            await reads.revisions.preflightRenderRecord({
              tenantId: facts.tenantId,
              documentId,
              revisionId,
              knownCatalogReferences: [...group.catalog],
              knownAssetIds: [...group.assets],
              maxSourceBytes: 2000000,
              maxNewCatalogEntries: 1000 - group.catalog.size,
              maxNewAssets: 500 - group.assets.size,
            });
            group.seen.add(key);
          }
        }
        if (expanded.has(key) && !group) return facts.revisions[revisionId];
        active.add(key);
        let r = facts.revisions[revisionId];
        if (r && r.documentId !== documentId) {
          // A caller-chosen ID already loaded as another document's pinned
          // dependency or lineage source must be indistinguishable from an
          // unknown ID (404), or the response would reveal the pin.
          if (selected) throw new StoreError("not-found");
          factFailure();
        }
        if (!r) {
          chargeHeaders();
          const remaining = Object.fromEntries(
            counters.map((k) => [k, budget[k].toString()]),
          );
          // B1 local depth1 equals policy traversal depth0. At the inclusive last
          // traversal level the local immutable read remains permitted.
          remaining.depth = 1;
          // DG-536: a kind with a picture limit of its own is held to that.
          const ownBytes = ownedMediaBytes(documentId);
          if (ownBytes !== null) remaining.assetBytes = String(ownBytes);
          const loaded = await reads.revisions.getCompleteRecord({
            tenantId: facts.tenantId,
            documentId,
            revisionId,
            budget: remaining,
          });
          chargeHeaders();
          for (const k of counters) {
            const n = amount(loaded.consumption[k]);
            const most =
              k === "assetBytes" ? BigInt(remaining.assetBytes) : budget[k];
            if (n > most) factFailure("read-budget-exceeded");
            // Image sizes are charged per distinct image below (DG-139).
            if (k === "assetBytes") continue;
            budget[k] -= n;
            consumed[k] += n;
          }
          if (loaded.consumption.depth !== 1) factFailure();
          const raw = loaded.record;
          if (
            raw.documentId !== documentId ||
            raw.id !== revisionId ||
            raw.lineage === undefined ||
            !Buffer.isBuffer(raw.sourceBytes)
          )
            factFailure();
          const contentHash = `sha256:${createHash("sha256").update(raw.sourceBytes).digest("hex")}`;
          if (raw.contentHash !== contentHash) factFailure();
          let yaml;
          try {
            yaml = new TextDecoder("utf-8", {
              fatal: true,
              ignoreBOM: true,
            }).decode(raw.sourceBytes);
          } catch {
            factFailure();
          }
          r = {
            ...raw,
            tenantId: facts.tenantId,
            contentHash,
            byteLength: raw.sourceBytes.byteLength,
            yaml,
            closureComplete: false,
            registrationSnapshot: raw.manifest.registrationSnapshot,
          };
          facts.revisions[r.id] = r;
          // Revision author display is validated by B1, but not exposed through
          // arbitrary revision metadata. Only selected public/proposal joins display it.
        }
        if (group) {
          for (const s of r.catalogSnapshots) group.catalog.add(s.reference);
          for (const id of r.assetIds) group.assets.add(id);
        }
        if (r.lineage !== null && !expanded.has(key)) {
          const first = await firstRelease(documentId, r.lineage);
          const source = await pub(
            first ?? r.lineage.sourcePublicationId,
            depth + 1,
            true,
          );
          if (
            source.documentId !== r.lineage.sourceDocumentId ||
            (first === null && source.revisionId !== r.lineage.sourceRevisionId)
          )
            factFailure();
        }
        const refs = new Set();
        const walked = new Set(
          closurePins(
            r,
            assetKind(facts.documents[documentId].kind)?.references ===
              "follow",
          ),
        );
        for (const pin of [
          ...r.dependencies,
          ...r.catalogSnapshots.flatMap((s) => s.sources),
        ]) {
          if (pin.reference !== undefined) {
            if (refs.has(pin.reference)) factFailure();
            refs.add(pin.reference);
          }
          if (!walked.has(pin)) continue;
          const childScope = pin.kind === "diagram" ? renderScope : null;
          if (
            group &&
            childScope !== null &&
            !group.references.has(pin.reference)
          ) {
            if (group.references.size >= 99)
              factFailure("read-budget-exceeded");
            group.references.add(pin.reference);
          }
          if (pin.authority?.type === "publication")
            await pub(pin.authority.publicationId, depth + 1, false);
          await rev(pin.documentId, pin.revisionId, depth + 1, childScope);
        }
        // An image's `owners` are its links to the revisions of this load
        // that name it: the policy asks only whether the revision it is
        // checking (or the asset resource's own revision) links the image,
        // and every such revision is one this load traverses. Its links to
        // other revisions of the tenant are never read, so copies saved by
        // someone else cannot make a load fail or reveal that the image
        // exists (DG-145 review). Each (image, revision) link is read once.
        const owner = (l) => {
          if (l?.revisionId !== r.id || l.documentId !== r.documentId)
            factFailure();
          return { documentId: l.documentId, revisionId: l.revisionId };
        };
        for (const id of r.assetIds) {
          const linkKey = JSON.stringify([id, r.id]);
          if (assetLinks.has(linkKey)) continue;
          assetLinks.add(linkKey);
          if (facts.assets[id]) {
            const l = await reads.assets.getRevisionLink({
              tenantId: facts.tenantId,
              id,
              revisionId: r.id,
            });
            chargeHeaders();
            facts.assets[id].owners.push(owner(l));
            continue;
          }
          const a = await reads.assets.getWithRevisionLink({
            tenantId: facts.tenantId,
            id,
            revisionId: r.id,
          });
          chargeHeaders();
          if (a.id !== id) factFailure();
          const size = amount(a.byteLength);
          if (size > BigInt(Number.MAX_SAFE_INTEGER)) factFailure();
          // DG-139: one load counts each distinct image once, as the
          // policy's closure does (a copy and its source revision, or a
          // document's publications, link the same images). No image bytes
          // are read, so the allowance is per load: `budget.assetBytes` is
          // not drawn down and a request's later load (the recheck under
          // lock) gets the same allowance.
          // DG-536: pictures under their kind's own limit were held to it,
          // per revision, as the record was read.
          if (ownedMediaBytes(r.documentId) === null)
            consumed.assetBytes += size;
          if (consumed.assetBytes > budget.assetBytes)
            factFailure("read-budget-exceeded");
          facts.assets[id] = {
            id: a.id,
            tenantId: facts.tenantId,
            status: a.status,
            contentHash: a.contentHash,
            byteLength: Number(size),
            contentType: a.contentType,
            owners: [owner(a.link)],
          };
        }
        if (facts.documents[documentId].visibility === "shared") {
          const authorities =
            await reads.publications.findExactRevisionAuthority({
              tenantId: facts.tenantId,
              targetDocumentId: documentId,
              revisionDocumentId: documentId,
              revisionId,
              after: null,
              limit: settings.readBudget.authorityCandidates,
            });
          chargeHeaders();
          if (!authorities.exhausted) factFailure("read-budget-exceeded");
          for (const p of authorities.items) await pub(p.id, depth, false);
        }
        r.closureComplete = true;
        active.delete(key);
        expanded.add(key);
        return r;
      }
      if (action === "session.read") {
        if (resource && resource.kind !== "session")
          factFailure("invalid-scope");
      } else if (resource?.kind === "folder") {
        await folders(resource.id);
        if (
          (operation.visibleParent === true ||
            (action === "folder.manage" &&
              (operation.accessMode === "inherited" ||
                // A hidden Public folder keeps the co-owners of the
                // folder above it (policy `curatedFolderAccess`).
                operation.accessMode === "restricted"))) &&
          facts.folders[resource.id].parentId !== null
        )
          await folders(facts.folders[resource.id].parentId);
        if (
          ["folder.create", "folder.manage", "recovery.reassign"].includes(
            action,
          )
        )
          await personalArea(resource.id);
      } else if (resource?.kind === "personal-root") {
        // The actor's own Personal root names no existing folder.
        if (action !== "folder.create") factFailure("invalid-scope");
        closedInput(resource, ["kind"]);
      } else if (
        resource?.kind === "public-root" ||
        resource?.kind === "catalog-root" ||
        resource?.kind === "design-root"
      ) {
        // The Public root, the Catalog root (DG-299) and the Design root
        // (DG-320) name no existing folder; the policy needs only the
        // administrator evidence the service binds.
        if (action !== "folder.create") factFailure("invalid-scope");
        closedInput(resource, ["kind"]);
      } else if (resource?.kind === "root") {
        // Root bootstrap names no existing folder; only selected owners load.
        if (action !== "folder.create") factFailure("invalid-scope");
        closedInput(resource, ["kind"]);
      } else if (resource?.kind === "publication")
        await pub(
          resource.id,
          0,
          true,
          operation.render === true ? `publication:${resource.id}` : null,
        );
      else if (resource?.kind === "proposal")
        await proposal(resource.id, 0, true, operation.render === true);
      else if (resource?.kind === "document") {
        closedInput(resource, ["kind", "id", "revisionId"]);
        // DG-337: the document's row and its head revision's closure in a
        // few set statements (a set of one), answered to the reads below
        // exactly as their one-by-one statements would answer; without the
        // set read (`documents.prefetchRecords`) each is read on its own
        // (the differential suite compares the two).
        if (
          settings.sharedReads &&
          typeof reads.documents?.prefetchRecords === "function"
        )
          await reads.documents.prefetchRecords({
            tenantId: facts.tenantId,
            ids: [requireUuid(resource.id)],
            budget: Object.fromEntries(
              counters.map((k) => [k, settings.budget[k].toString()]),
            ),
          });
        if (operation.view === "publication")
          await pub(
            operation.publicationId,
            0,
            true,
            operation.render === true
              ? `publication:${operation.publicationId}`
              : null,
          );
        else if (operation.view === "proposal-snapshot")
          await proposal(
            operation.proposalId,
            0,
            true,
            operation.render === true,
          );
        await doc(resource.id);
        await rev(
          resource.id,
          resource.revisionId ?? facts.documents[resource.id].headRevisionId,
          0,
          operation.render === true
            ? `revision:${resource.id}:${resource.revisionId ?? facts.documents[resource.id].headRevisionId}`
            : null,
          resource.revisionId !== undefined,
        );
        if (
          action === "history.restore" &&
          resource.revisionId !== facts.documents[resource.id].headRevisionId
        )
          await rev(resource.id, facts.documents[resource.id].headRevisionId);
        if (operation.compareRevisionId)
          await rev(
            resource.id,
            operation.compareRevisionId,
            0,
            operation.render === true
              ? `revision:${resource.id}:${operation.compareRevisionId}`
              : null,
            true,
          );
      } else factFailure("invalid-scope");
      if (["document.deleted.read", "document.restore"].includes(action)) {
        const selected = facts.documents[resource.id];
        if (selected.publicationId !== null) await pub(selected.publicationId);
      }
      if (
        action === "copy.create" &&
        operation.destinationFolderId !== undefined
      ) {
        await folders(requireUuid(operation.destinationFolderId));
        await personalArea(operation.destinationFolderId);
      }
      // GitHub #16: a folder goes to the Trash with its contents, so nothing
      // about them is a fact of the folder's own decision; the service
      // decides every item inside on its own facts.
      if (action === "folder.delete" && resource?.kind !== "folder")
        factFailure("invalid-scope");
      if (action === "document.delete") {
        facts.complete.deletionReferences = true;
        facts.deletionReferences = {
          [resource.id]: await reads.documents.hasRetainedForeignPublication({
            tenantId: facts.tenantId,
            documentId: resource.id,
          }),
        };
      }
      if (action === "resource.move") {
        await folders(requireUuid(operation.destinationFolderId));
        await personalArea(operation.destinationFolderId);
        await personalArea(
          resource.kind === "document"
            ? facts.documents[resource.id].folderId
            : resource.id,
        );
        let documentIds = [resource.id];
        if (resource.kind === "folder") {
          const subtree = await reads.folders.readSubtree({
            tenantId: facts.tenantId,
            id: resource.id,
            maxDepth: settings.limits.maxFolderDepth - 1,
            maxNodes: settings.limits.maxClosureNodes,
            maxMembers: walkMembers(),
          });
          chargeHeaders();
          if (subtree.complete !== true) factFailure();
          for (const f of subtree.items) await folders(f.id);
          const folderIds = subtree.items.map((f) => f.id);
          documentIds = await reads.documents.listSubtreeDocumentIds({
            tenantId: facts.tenantId,
            folderIds,
            maxNodes: settings.limits.maxClosureNodes,
          });
          // DG-673: a file in the Trash moves with its folder, named apart from the living ones.
          for (const id of documentIds) await doc(id);
          const inTrash = (id) => facts.documents[id].deletedAt !== null;
          // The subfolders in the Trash keep their place, so they and their files move along too.
          // Named apart: the command moves nothing in them, and no other reader of the lists
          // above takes them for living ones.
          const { maxClosureNodes } = settings.limits,
            roomFor = (used) => Math.max(maxClosureNodes - used, 1);
          const trashedFolderIds = await reads.folders.listTrashedSubfolderIds({
            tenantId: facts.tenantId,
            folderIds,
            // Not the depth limit of folders: earlier moves may have taken them below it. The
            // number of folders stays bounded.
            maxDepth: 256,
            maxNodes: roomFor(folderIds.length),
          });
          chargeHeaders();
          if (folderIds.length + trashedFolderIds.length > maxClosureNodes)
            factFailure("read-budget-exceeded");
          await trashedFolders(trashedFolderIds, resource.id);
          const trashedFolderDocumentIds = trashedFolderIds.length
            ? await reads.documents.listTrashedFolderDocumentIds({
                tenantId: facts.tenantId,
                folderIds: trashedFolderIds,
                maxNodes: roomFor(documentIds.length),
              })
            : [];
          chargeHeaders();
          if (
            documentIds.length + trashedFolderDocumentIds.length >
            maxClosureNodes
          )
            factFailure("read-budget-exceeded");
          facts.subtrees = {
            [resource.id]: {
              complete: true,
              folderIds,
              documentIds: documentIds.filter((id) => !inTrash(id)),
              trashedIds: documentIds.filter(inTrash),
              trashedFolderIds,
              trashedFolderDocumentIds,
            },
          };
          documentIds = [...documentIds, ...trashedFolderDocumentIds];
        } else if (mayBelong(facts.documents[resource.id].kind, "table")) {
          // DG-574: the charts of the moved document move with it, and a
          // chart's table with the chart (DG-593).
          const owned = await reads.documents.listOwnedIds({
            tenantId: facts.tenantId,
            documentId: resource.id,
            maxNodes: settings.limits.maxClosureNodes - 1,
          });
          chargeHeaders();
          facts.complete.ownedCharts = true;
          facts.ownedCharts = { [resource.id]: owned };
          // The tables in the Trash on their own go along in the store, so
          // their drafts count too. Named apart: the command does not move them.
          const left = settings.limits.maxClosureNodes - 1 - owned.length,
            trashed = await reads.documents.listTrashedTableIds({
              tenantId: facts.tenantId,
              documentId: resource.id,
              maxNodes: Math.max(left, 1),
            });
          chargeHeaders();
          if (trashed.length > left) factFailure("read-budget-exceeded");
          facts.complete.trashedTables = true;
          facts.trashedTables = { [resource.id]: trashed };
          documentIds = [resource.id, ...owned, ...trashed];
        }
        facts.complete.history = true;
        facts.complete.subtrees = true;
        facts.history = Object.create(null);
        facts.publicationHistory = Object.create(null);
        let publicationCount = 0;
        for (const id of documentIds) {
          await doc(id);
          const ids = await reads.revisions.listCompleteHistoryIds({
            tenantId: facts.tenantId,
            documentId: id,
            maxNodes: Math.min(
              settings.limits.maxClosureNodes,
              Number(budget.nodes),
            ),
          });
          chargeHeaders();
          if (!ids.length) factFailure();
          facts.history[id] = ids;
          for (const revisionId of ids) await rev(id, revisionId);
          const publications =
            await reads.publications.listCompleteTargetPublicationIds({
              tenantId: facts.tenantId,
              documentId: id,
              maxNodes: Math.min(
                settings.limits.maxClosureNodes - publicationCount,
                Number(budget.nodes),
              ),
            });
          chargeHeaders();
          publicationCount += publications.length;
          if (
            facts.documents[id].publicationId !== null &&
            !publications.includes(facts.documents[id].publicationId)
          )
            factFailure();
          facts.publicationHistory[id] = publications;
          for (const publicationId of publications) {
            const selected = await pub(publicationId);
            if (selected.documentId !== id) factFailure();
          }
        }
        facts.complete.publicationHistory = true;
      }
      chargeHeaders();
      facts.readConsumption = {
        ...Object.fromEntries(counters.map((k) => [k, consumed[k].toString()])),
        depth: maxDepth,
        folderMembers,
      };
      facts.readRemaining = {
        ...Object.fromEntries(counters.map((k) => [k, budget[k].toString()])),
        depth: Number(settings.budget.depth) - maxDepth,
        folderMembers: settings.readBudget.folderMembers - folderMembers,
      };
      await mergedPublication(tx, facts, action, resource, operation);
      // DG-332: the load succeeded, so its folders are now the transaction's.
      for (const [id, members] of pending) {
        const before = charged.byFolder.get(id) ?? 0;
        if (members > before) {
          charged.byFolder.set(id, members);
          charged.total += members - before;
        }
      }
      return facts;
    },
  };
}
