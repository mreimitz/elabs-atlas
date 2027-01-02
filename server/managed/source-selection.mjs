import { StoreError } from "./store-errors.mjs";
import { createServiceContext, validateRequest } from "./service-context.mjs";
import { registrationNamespace } from "./facts.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  evaluatePolicy,
} from "./policy.mjs";
import { outOfTrash, ownedBy } from "./owned-charts.mjs";
import {
  canonicalMetadata,
  hashMetadata,
  hashContent,
  createContentCompatibility,
} from "./content-compatibility.mjs";
import { createCatalogCompatibility } from "./catalog-compatibility.mjs";
import { MAX_FINDINGS, MORE_FINDINGS, moreFindings } from "./story-compile.mjs";
import { manifestFromCatalogInspection } from "./repositories/catalog.mjs";
import {
  mapScopedDiagnostic,
  projectDiagnostic,
  publishedTitle,
  validateManagedModel,
} from "./projections.mjs";
import {
  catalogPinsProblem,
  catalogSnapshotProblem,
} from "./catalog-snapshot.mjs";
import { assetKind, MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
  referencedBlocks,
  referencedTargets,
} from "./document-references.mjs";
import {
  deriveOverrideBases,
  overrideContainers,
  overrideSourceHashes,
} from "./document-overrides.mjs";
import { documentWorkspaceImages } from "./document-assets.mjs";
import { currentDesignSlugs } from "./design-change-services.mjs";
import { subjectData } from "./design-resolution.mjs";
import {
  mayNameDocumentDesign,
  publishedDesignNames,
} from "./design-names.mjs";
import { DOCUMENT_DESIGN_IDS } from "./document-kinds.mjs";
import {
  blockViewAccepts,
  directiveAccepts,
  elementIdsOf,
  imageAccepts,
  MAX_DOCUMENT_PINS,
  nodeProblem,
  REFERENCE_MESSAGES,
  referenceDiagnostic,
  referenceRefusal,
  storyRefusal,
  profileRefusal,
  partProblem,
  sectionProblem,
  stepProblem,
  wrongKindMessage,
} from "./document-pins.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import {
  inspectProfileDescriptor,
  profileReferenceRules,
} from "./profile-descriptor.mjs";
import {
  profileMessages,
  profileTargetProblem,
  yamlKindOf,
  wsDocumentId,
} from "./profile-checks.mjs";
import {
  approvedTemplateVersion,
  defaultTemplateName,
  folderTemplate,
  presentationFront,
  resolveTemplate,
} from "./story-templates.mjs";
import {
  loadStoryEmbeds,
  loadStorySections,
  storyInlineReferenceText,
} from "./story-embeds.mjs";
import {
  STORY_SECTION_MISSING,
  STORY_SELF_MESSAGE,
  STORY_WRONG_KIND,
  storyReferenceTargets,
  storyLinkIds,
  storyUseAccepts,
} from "./story-references.mjs";
import { SECTION_CODES } from "./story-diagnostics.mjs";
import { isUnfinishedFinding } from "./story-save-problems.mjs";
import contract from "./managed-contract.mjs";

export const CONTENT_RENDERER = "atlas-managed-v1";
/**
 * DG-294: the diagnostics of a content inspection as a save stores them. Every compiler finding
 * (`issues`) is replaced by its fixed scoped sentence (projections.mjs `mapScopedDiagnostic`).
 * A story's section instance tree findings (`sectionIssues`: L-312, L-314, L-501..L-504) keep
 * their message, as the reference diagnostics do (`projectDiagnostic`): the server builds them
 * from the saver's own text and the linked sources the saver may read, and a source they may not
 * read only ever gives the fixed L-312 sentence naming the instance path they read
 * (story-compile.mjs `compileStorySections`). Control characters become spaces and a message is
 * cut at the contract's 2000 characters. Anything else in `sectionIssues` is scoped as well.
 * `{ scoped, own }`: the scoped diagnostics and the section findings, in inspection order.
 */
export function inspectionDiagnostics(inspection) {
  const scoped = (inspection?.issues ?? inspection?.diagnostics ?? []).map(
    storedDiagnostic,
  );
  const own = [];
  for (const issue of inspection?.sectionIssues ?? [])
    if (Object.hasOwn(SECTION_CODES, issue?.code))
      own.push(sectionFinding(issue));
    else scoped.push(mapScopedDiagnostic(issue));
  return { scoped, own };
}
const isMoreFindings = (finding) =>
  !finding.code && MORE_FINDINGS.test(finding.message);
/**
 * DG-SLOW: a story's findings as a save stores them, the one that says there are more included:
 * at most `MAX_FINDINGS`, which is what the contract lets a revision hold. The compiler's list
 * may be one longer, and the section and reference findings come after it. What the save decides
 * is decided before this. Kept first are the first of each code, severity and stage, then every
 * unfinished slide and section, which readiness names one by one; then the earliest.
 */
export function storedFindings(found) {
  if (found.length <= MAX_FINDINGS) return found;
  const own = found.filter((finding) => !isMoreFindings(finding));
  const before = found
    .filter(isMoreFindings)
    .reduce((n, { message }) => n + Number(MORE_FINDINGS.exec(message)[1]), 0);
  const kept = new Set();
  const keep = (finding) => {
    if (kept.size < MAX_FINDINGS - 1) kept.add(finding);
  };
  const seen = new Set();
  for (const finding of own) {
    const kind = `${finding.code} ${finding.severity} ${finding.stage}`;
    if (!seen.has(kind)) keep(finding);
    seen.add(kind);
  }
  own.filter((d) => isUnfinishedFinding(d) || d.code === "L-502").forEach(keep);
  own.forEach(keep);
  return [
    ...own.filter((finding) => kept.has(finding)),
    projectDiagnostic({
      severity: "warning",
      stage: "structure",
      message: moreFindings(before + own.length - kept.size),
    }),
  ];
}
/**
 * A diagnostic as a revision stores and shows it: the fixed scoped sentence, except an unfinished
 * slide's, which names only the slide of the text a reader of the revision reads anyway and is
 * what the story's author, an approver and an MCP client act on (owner ruling 2026-11-09). So
 * does DG-SLOW's "there are more findings", which is the compiler's own sentence and a number.
 */
function storedDiagnostic(issue) {
  const scoped = mapScopedDiagnostic(issue);
  return typeof issue.message === "string" &&
    (isUnfinishedFinding(issue) || isMoreFindings(issue))
    ? projectDiagnostic({ ...scoped, message: issue.message.slice(0, 2000) })
    : scoped;
}
function sectionFinding(issue) {
  const message = String(issue.message ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .trim()
    .slice(0, 2000)
    .replace(/[\ud800-\udbff]$/, "");
  const range = issue.range;
  return projectDiagnostic({
    severity: ["info", "warning", "error"].includes(issue.severity)
      ? issue.severity
      : "error",
    stage: SECTION_CODES[issue.code].stage,
    code: issue.code,
    message: message || SECTION_CODES[issue.code].summary,
    ...(Array.isArray(range) &&
    range.length === 2 &&
    range.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 2000000) &&
    range[0] <= range[1]
      ? { range: [range[0], range[1]] }
      : {}),
  });
}
/** Exact UTF-8 source bytes of any kind, bounded by the largest kind limit. */
export function exactSource(text) {
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text, "utf8") > MAX_ASSET_SOURCE_BYTES ||
    Buffer.from(text, "utf8").toString("utf8") !== text
  )
    throw new StoreError("invalid-input");
  return Buffer.from(text, "utf8");
}
export function requireAuthoring(facts, actor, now, id) {
  const d = facts.documents[id],
    a = effectiveDocumentAccess({ facts, actor, now, documentId: d.id });
  if (draftAccess(a, d, actor.id) === null) throw new StoreError("not-found");
}
export function revisionDto(r) {
  const out = Object.fromEntries(
    [
      "id",
      "documentId",
      "parentRevisionId",
      "restoredFromRevisionId",
      "actorId",
      "createdAt",
      "summary",
      "yaml",
      "contentHash",
      "schemaVersion",
      "valid",
      "lineage",
      "reviewBasePublicationId",
    ].map((k) => [k, r[k]]),
  );
  out.diagnostics = r.diagnostics.map(storedDiagnostic);
  return validateManagedModel("Revision", out);
}
export function normalizeDiagramReference(reference) {
  validateRequest("DiagramReference", reference);
  return `${reference.startsWith("ws/") ? "" : "ws/"}${reference.replace(/\.ya?ml$/, "")}`;
}
const descriptor = (role, vendor) => ({
  format: "atlas-catalog-v1",
  role,
  vendor,
});
const slotOf = (role, vendor) => `${role}:${vendor ?? ""}`;
/**
 * DG-103: the references a request should select as built-in (`sources: []`): used by the YAML,
 * not selected, known to the release catalog, and in a namespace nobody registered. A registered
 * hierarchy stops completion altogether; an unknown name is left for the compiler's ref-missing.
 */
export function builtInCompletion({ used, covered, known, registered }) {
  if (registered.has(slotOf("hierarchy", null))) return [];
  return [...new Set(used)]
    .filter((reference) => !covered.has(reference) && known.has(reference))
    .filter((reference) => {
      const vendor = reference.split("/")[1];
      return (
        !registered.has(slotOf("vendor", vendor)) &&
        !registered.has(slotOf("parts", vendor))
      );
    })
    .sort();
}
const sourceOfPin = (pin) =>
  pin.authority.type === "publication"
    ? { type: "publication", publicationId: pin.authority.publicationId }
    : {
        type: "revision",
        documentId: pin.documentId,
        revisionId: pin.revisionId,
      };
/** DG-103: a revision's retained pins as the explicit selections that reproduce them. */
export function inheritedSelections(revision) {
  return [
    ...revision.dependencies.map((pin) => ({
      kind: "diagram",
      reference: pin.reference,
      source: sourceOfPin(pin),
    })),
    ...revision.catalogSnapshots.flatMap((snapshot) =>
      snapshot.requestedReferences.map((reference) => ({
        kind: "catalog",
        reference,
        sources: snapshot.sources.map((pin) => ({
          descriptor: {
            format: "atlas-catalog-v1",
            role: pin.role,
            vendor: pin.vendor,
          },
          source: sourceOfPin(pin),
        })),
      })),
    ),
  ];
}
const unhash = (h) => h?.replace(/^sha256:/, "");
const dependency = (s) => ({
  kind: "catalog",
  reference: s.reference,
  catalogEntry: structuredClone(s.catalogEntry),
  metadataHash: unhash(s.metadataHash),
  provenance: s.provenance,
  iconIndexHash: unhash(s.iconIndexHash),
  sourcePins: s.sources.map((p) => ({
    ...structuredClone(p),
    contentHash: unhash(p.contentHash),
  })),
});
export async function boundedMetadata(tx, c, state, fn) {
  const reads = tx.readModels.withMetadataBudget({
    maxBytes: state.readBudget.metadataBytes,
  });
  const result = await fn(reads);
  state.readBudget.metadataBytes = (
    BigInt(state.readBudget.metadataBytes) -
    BigInt(reads.metadataConsumption().total)
  ).toString();
  return result;
}
/** One exact-source preparation path. Handles are factory-owned; they confer no authority. */
/**
 * A save whose catalog references cannot be resolved or stored is invalid content (422
 * validation-failed), never an invalid request. `diagnostics` name the failing reference, the
 * catalog source and the reason; validation answers them as its result and the MCP tools return
 * them with the refused save. A message holds only the person's own references, a catalog
 * source descriptor and a fixed reason: no source content, document or revision ID.
 */
export class CatalogRefusal extends StoreError {
  constructor(diagnostics) {
    super("invalid-content");
    this.diagnostics = diagnostics;
  }
}
/**
 * DG-275: refusals of a capture whose catalog registration namespace changed before its commit
 * (an administrator's Public read registers each catalog file it converts). Only these may be
 * prepared again; see `namespaceChanged`.
 */
const namespaceRefusals = new WeakSet();
/** Whether `error` is the recheck's refusal of a changed catalog registration namespace. */
export function namespaceChanged(error) {
  return namespaceRefusals.has(error);
}
/** A catalog source as the descriptor a dependencySelections source names it by. */
const sourceName = ({ role, vendor = null }) =>
  role === "hierarchy"
    ? 'the catalog folder tree {role: "hierarchy", vendor: null}'
    : `the catalog source {role: "${role}", vendor: ${JSON.stringify(vendor)}}`;
/** One refusal diagnostic, placed at the first reference's first occurrence in the YAML. */
function refusal(yamlText, references, reason, code) {
  const shown = references.slice(0, 3);
  const names =
    shown.join(", ") +
    (references.length > shown.length
      ? ` and ${references.length - shown.length} more`
      : "");
  const at = shown.length ? yamlText.indexOf(shown[0]) : -1;
  return projectDiagnostic({
    severity: "error",
    stage: "catalog",
    ...(code ? { code } : {}),
    message: `${names ? `${names}: ` : ""}${reason}`.slice(0, 2000),
    ...(at >= 0 ? { range: [at, at + shown[0].length] } : {}),
  });
}
const REFUSAL_CODES = new Set(
  contract.components.schemas.Diagnostic.properties.code.enum,
);
/** The refusal diagnostics of a catalog inspection that is not valid. */
function catalogRefusals(resolved, p, yamlText) {
  const contexts = new Map(
    (resolved.selectionContexts ?? []).map((c) => [
      c.namespace,
      c.requiredDescriptors,
    ]),
  );
  const pinned = new Set(
    p.selectedSources
      .filter((s) => s.kind === "catalog" && s.selectionReference)
      .map((s) => s.selectionReference),
  );
  const needing = ({ role, vendor = null }) => {
    const found = p.requestedReferences.filter(
      (reference) =>
        role === "hierarchy" ||
        (contexts.get(reference.split("/")[1]) ?? []).some(
          (d) => d.role === role && d.vendor === vendor,
        ),
    );
    return found.length ? found : p.requestedReferences;
  };
  const errors = resolved.diagnostics.filter((d) => d.severity === "error");
  // A missing source explains the references it hides, so it is listed first.
  const order = (d) => (d.code === "catalog-reference-missing" ? 1 : 0);
  return errors
    .sort((a, b) => order(a) - order(b))
    .map((issue) => {
      if (issue.code === "catalog-reference-missing")
        return refusal(
          yamlText,
          [issue.requestedReference],
          pinned.has(issue.requestedReference)
            ? "no catalog entry has this name in the catalog sources pinned for it."
            : "no catalog entry has this name in Public/Catalog.",
          issue.code,
        );
      if (issue.code === "catalog-context-unknown")
        return refusal(
          yamlText,
          needing(issue),
          `Atlas could not establish whether Public/Catalog registers ${sourceName(issue)}, which this reference needs. Save again.`,
          issue.code,
        );
      if (issue.code === "catalog-source-unavailable") {
        const references = needing(issue);
        return refusal(
          yamlText,
          references,
          references.some((reference) => pinned.has(reference))
            ? `its pinned catalog sources leave out ${sourceName(issue)}, which Public/Catalog registers and this reference needs. Add a source with that descriptor to its dependencySelections entry, or give sources: [] to use the current Public/Catalog.`
            : `Atlas could not read ${sourceName(issue)}, which Public/Catalog registers and this reference needs; it may not be published or shared with this person.`,
          issue.code,
        );
      }
      const code = REFUSAL_CODES.has(issue.code) ? issue.code : undefined;
      const source = issue.role ? sourceName(issue) : "a catalog source";
      return refusal(
        yamlText,
        issue.role ? needing(issue) : p.requestedReferences,
        `${source} cannot be used${code ? ` (${code})` : ""}; pin a valid version of it, or give sources: [] to use the current Public/Catalog.`,
        code,
      );
    });
}
/**
 * Store errors that are infrastructure, budgets or a lost session, never "cannot read this
 * target": they propagate from a derivation instead of reading as ref-missing (DG-137).
 */
export const INFRASTRUCTURE = new Set([
  "unavailable",
  "read-budget-exceeded",
  "capacity-exceeded",
  "store-unavailable",
  "transaction-retry-required",
  "transaction-closed",
  "authentication-required",
]);
export function createSourceSelection(config) {
  const c = config.context ?? createServiceContext(config),
    content = config.contentCompatibility ?? createContentCompatibility(),
    catalog = config.catalogCompatibility ?? createCatalogCompatibility(),
    handles = new WeakMap(),
    // DG-572: what an operator restore knows beside the stored facts, by its policy state
    // (`restoring`). Every other caller's state has no entry.
    restores = new WeakMap();
  async function load(tx, actor, state, action, resource, operation = {}) {
    // Policy validation flags are trusted service evidence, not loader inputs.
    const factualOperation = Object.fromEntries(
      Object.entries(operation).filter(([key]) =>
        [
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
          "movePhase",
          "destinationFolderId",
          "preview",
        ].includes(key),
      ),
    );
    const f = await c.load(
      tx,
      actor,
      state,
      action,
      resource,
      factualOperation,
    );
    c.decide(
      f,
      actor,
      state.now,
      action,
      resource.kind === "document" && !resource.revisionId
        ? { ...resource, revisionId: f.documents[resource.id].headRevisionId }
        : resource,
      operation,
    );
    return f;
  }
  /** Whether the actor may read a publication (`publication.read`); a denial is false. */
  /**
   * DG-323: the document design names a front matter's `design` may take for this reader
   * (`publishedDesignNames`), or null while none is published (the release's names stay the
   * list). DG-611: besides the Design area's, the published designs of folder design systems
   * the reader may read, so content in a folder may name its system's design; a design the
   * reader may not read is neither accepted nor listed.
   */
  async function documentDesignNames(tx, actor, state) {
    const area = publishedDesignNames(
      await tx.designRecords.publishedDocumentDesignTexts(),
    );
    if (typeof tx.designRecords.folderDocumentDesignTexts !== "function")
      return area;
    const readable = readablePublication(tx, actor, state),
      texts = [];
    for (const row of await tx.designRecords.folderDocumentDesignTexts())
      if (await readable({ publicationId: row.publicationId }))
        texts.push(row.text);
    const inFolders = publishedDesignNames(texts);
    if (!inFolders) return area;
    return [
      ...new Set([...(area ?? DOCUMENT_DESIGN_IDS), ...inFolders]),
    ].sort();
  }
  function readablePublication(tx, actor, state) {
    return async ({ publicationId }) => {
      try {
        await load(tx, actor, state, "publication.read", {
          kind: "publication",
          id: publicationId,
        });
        return true;
      } catch (error) {
        if (error instanceof StoreError && error.code === "not-found")
          return false;
        throw error;
      }
    };
  }
  async function selected(tx, actor, state, source, expectedKind) {
    validateRequest("SourceSelection", source);
    const restoring = restores.get(state),
      planned =
        source.type === "revision"
          ? restoring?.planned.get(source.documentId)
          : undefined,
      trusted =
        source.type === "revision" &&
        restoring?.trusted.has(source.documentId) === true,
      resource = {
        kind: "document",
        id: source.documentId,
        revisionId: source.revisionId,
      };
    if (planned && planned.r.id !== source.revisionId)
      throw new StoreError("not-found");
    const f = planned
      ? {
          documents: { [planned.d.id]: planned.d },
          revisions: { [planned.r.id]: planned.r },
          publications: {},
        }
      : source.type === "publication"
        ? await load(tx, actor, state, "publication.read", {
            kind: "publication",
            id: source.publicationId,
          })
        : trusted
          ? await c.load(tx, actor, state, "reference.read", resource, {})
          : await load(tx, actor, state, "reference.read", resource);
    const p =
        source.type === "publication"
          ? f.publications[source.publicationId]
          : null,
      r = f.revisions[p?.revisionId ?? source.revisionId],
      d = f.documents[r.documentId];
    exactSource(r.yaml);
    if (!p && !planned && !trusted) requireAuthoring(f, actor, state.now, d.id);
    // DG-137: a document is pinned as `doc` (an ::include of it); DG-145: an
    // Image asset as `image` (a Markdown image naming it); DG-260: a project
    // file as `project` (another project's `related`).
    if (
      assetKind(d.kind)?.dependencySource !==
      ([
        "catalog",
        "doc",
        "image",
        "project",
        "story",
        "product",
        // DG-554: a chart, pinned by a document's ::chart-asset.
        "chart",
        // DG-539: a story's whiteboard scene (migration 141).
        "whiteboard",
      ].includes(expectedKind)
        ? expectedKind
        : "diagram")
    )
      throw new StoreError("invalid-input");
    return {
      f,
      r,
      d,
      p,
      authority: p
        ? {
            type: "publication",
            publicationId: p.id,
            targetDocumentId: p.documentId,
          }
        : { type: "direct" },
    };
  }
  /**
   * `selected` once per source within one capture or recheck (`memo`, a Map that call owns).
   * Every reference of a catalog file binds the same registered sources, and each load reads
   * that file's whole closure again (DG-129). One call has one transaction, actor and clock and
   * writes nothing, so a repeated load could not answer differently.
   */
  function selectedOnce(memo, tx, actor, state, source, expectedKind) {
    validateRequest("SourceSelection", source);
    const key = JSON.stringify(
      source.type === "publication"
        ? [expectedKind, source.publicationId]
        : [expectedKind, source.documentId, source.revisionId],
    );
    if (!memo.has(key))
      memo.set(key, selected(tx, actor, state, source, expectedKind));
    return memo.get(key);
  }
  /**
   * DG-137: the source a document's reference to `documentId` pins, through the same `selected`
   * authority as a client selection: the target's current publication when the saver may read it,
   * else its head revision when the saver may author it, else null. Null for an unknown, trashed
   * or unreadable target alike; a target that can never be pinned is null too.
   *
   * DG-574: a chart that belongs to `parentId`, the document being saved, is a part of it: the
   * save pins the chart's newest saved state, the head, also when an earlier one is published.
   * A head that is the published revision is pinned as that publication.
   */
  async function readableTarget(
    memo,
    tx,
    actor,
    state,
    documentId,
    { known, parentId = null } = {},
  ) {
    const row = known ?? (await documentRow(tx, documentId, state));
    if (!row) return null;
    const kind = assetKind(row.kind)?.dependencySource ?? null;
    if (!kind) return null;
    const attempts = [];
    if (row.publicationId)
      attempts.push({ type: "publication", publicationId: row.publicationId });
    attempts.push({
      type: "revision",
      documentId: row.id,
      revisionId: row.headRevisionId,
    });
    const own = ownedBy(row, parentId);
    let published = null;
    for (const source of attempts) {
      try {
        const got = await selectedOnce(memo, tx, actor, state, source, kind);
        const target = { ...got, kind, source };
        if (!own || !got.p || got.r.id === row.headRevisionId) return target;
        published = target;
      } catch (e) {
        if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      }
    }
    return published;
  }
  /**
   * The document row `documentId`, null when there is none; infrastructure failures propagate.
   * A document the same operator restore is about to write counts as there (`restoring`).
   */
  async function documentRow(tx, documentId, state) {
    const planned = restores.get(state)?.planned.get(documentId);
    if (planned) return planned.d;
    try {
      return await tx.documents.get(documentId);
    } catch (e) {
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      return null;
    }
  }
  /**
   * DG-224 (RS-18 template contract section 8): the targets of a story's slide-body embeds for
   * the person in `actor` (story-embeds.mjs `loadStoryEmbeds`), the data the compiler resolver
   * is built from. One target, through the same `selected` authority a reference pins with:
   * a live target's current publication the person may read is `published`, else its head
   * revision they may author is `draft`; a trashed one is `withdrawn` when they could read its
   * last publication were it not in the Trash (the document resolver's withdrawn probe; no right
   * to the Trash needed); anything else, unknown, unreadable or of a kind that is never a part,
   * is null. Nothing of a target but its kind, status and (for a story) slide embeds is kept.
   * `documentId` is the story itself (its slides come from `yamlText`), or null for a new one.
   * DG-574: with `saving`, a chart of the story itself counts as `published`: it is published
   * with the story, so a save does not warn that it is only a draft. An approval asks without
   * it, after the story's charts were published.
   */
  async function storyEmbeds(
    tx,
    actor,
    state,
    { yamlText, documentId = null, memo = new Map(), saving = false },
  ) {
    return loadStoryEmbeds({
      text: yamlText,
      self: documentId,
      lookup: async (id) => {
        const row = await documentRow(tx, id, state);
        const kind = assetKind(row?.kind)?.dependencySource ?? null;
        if (!row || !kind) return null;
        if (row.deletedAt == null) {
          const got = await readableTarget(memo, tx, actor, state, id, {
            known: row,
          });
          return got
            ? {
                kind,
                status:
                  got.p || (saving && ownedBy(row, documentId))
                    ? "published"
                    : "draft",
                text: got.r.yaml,
              }
            : null;
        }
        return withdrawnTarget(tx, actor, state, row, kind);
      },
    });
  }
  /**
   * DG-294 (criteria 4 and 6): the linked-section sources of a story for the person in `actor`
   * (story-embeds.mjs `loadStorySections`), the data the compiler's section instance tree reads
   * at a save and an approval. A shared section follows its source's current approved
   * publication, so only that is read: the publication the person may read is `{ text }`; one
   * they may not read is read without their rights, only so a cycle through it is found, and
   * leaves the loader as the linked members of its sections alone (`restricted`); a story with
   * no publication, a trashed one and any other kind are null. `documentId` is the story itself
   * (never looked up), or null for a new one.
   */
  async function storySections(
    tx,
    actor,
    state,
    { yamlText, documentId = null, memo = new Map() },
  ) {
    return loadStorySections({
      text: yamlText,
      self: documentId,
      lookup: async (id) => {
        const row = await documentRow(tx, id, state);
        if (
          !row ||
          row.deletedAt != null ||
          !row.publicationId ||
          assetKind(row.kind)?.dependencySource !== "story"
        )
          return null;
        try {
          const got = await selectedOnce(
            memo,
            tx,
            actor,
            state,
            { type: "publication", publicationId: row.publicationId },
            "story",
          );
          return { text: got.r.yaml };
        } catch (e) {
          if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
        }
        const publication = await tx.publications.get(row.publicationId);
        const revision = publication
          ? await tx.revisions.get(publication.revisionId)
          : null;
        if (!revision || revision.documentId !== id) return null;
        return {
          restricted: true,
          text: Buffer.from(revision.sourceBytes).toString("utf8"),
        };
      },
    });
  }
  async function withdrawnTarget(tx, actor, state, row, kind) {
    const publicationId = row.publicationId;
    if (!publicationId) return null;
    let facts;
    try {
      facts = await c.load(
        tx,
        actor,
        state,
        "document.deleted.read",
        { kind: "document", id: row.id },
        { view: "publication", publicationId },
      );
    } catch (e) {
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      return null;
    }
    const tombstone = facts.documents[row.id],
      p = facts.publications[publicationId],
      r = p ? facts.revisions[p.revisionId] : null;
    if (!tombstone || tombstone.deletedAt == null || p?.documentId !== row.id)
      return null;
    if (!r) return null;
    const decision = evaluatePolicy({
      facts: {
        ...facts,
        documents: outOfTrash(facts.documents, row.id),
      },
      actor,
      now: state.now,
      action: "publication.read",
      resource: { kind: "publication", id: publicationId },
      operation: {},
    });
    if (!decision.allowed) {
      if (["policy-unavailable", "capacity-exceeded"].includes(decision.code))
        throw new StoreError("unavailable");
      return null;
    }
    return { kind, status: "withdrawn", text: r.yaml };
  }
  /**
   * DG-331: whether `documentId` is a trashed item the person could read were it not in the
   * Trash (`withdrawnTarget`, the resolver's `withdrawn` rule), so a refusal may say it is in
   * the Trash: false for an unknown, live or unreadable one, which stay indistinguishable.
   */
  async function trashedTarget(tx, actor, state, documentId) {
    const row = await documentRow(tx, documentId, state);
    const kind = assetKind(row?.kind)?.dependencySource ?? null;
    if (!row || !kind || row.deletedAt == null) return false;
    return (await withdrawnTarget(tx, actor, state, row, kind)) !== null;
  }
  /**
   * Fragment warnings (step, node, section, part) of `directives` against the pinned revision.
   * DG-443: a pinned diagram past a diagram's YAML write bounds (safe-yaml.mjs
   * `yamlWriteProblem`, `YAML_WRITE_LIMITS`; a revision stored before DG-64 may be) reaches
   * neither the engine's step reader nor `safeYaml`: like a diagram too large to read here, it
   * gets no step or node warning, as warnings never block a save.
   */
  async function fragmentWarnings(directives, got, diagnostics) {
    let steps, elements, body, readable;
    const withinBounds = () =>
      (readable ??= yamlWriteProblem(got.r.yaml) === null);
    for (const directive of directives) {
      const fragment = directive.fragment ?? {};
      const at = (key) =>
        directive.attributeRanges?.[key]?.value ?? directive.headRange;
      let problem = null,
        key = null;
      if (fragment.step !== undefined && got.kind === "diagram") {
        if (steps === undefined)
          steps =
            typeof content.storyStepIdsOf === "function" && withinBounds()
              ? await content.storyStepIdsOf(got.r.yaml).catch((cause) => {
                  throw new StoreError("unavailable", { cause });
                })
              : null;
        if (steps) [problem, key] = [stepProblem(steps, fragment.step), "step"];
      }
      if (!problem && fragment.node !== undefined && got.kind === "diagram") {
        if (elements === undefined) {
          elements = null;
          // The pure reader's own parse budget (no store read): a diagram too large to read
          // here gets no node warning, as warnings never block a save.
          try {
            const read = withinBounds() ? safeYaml(got.r.yaml) : { ok: false };
            if (read.ok) elements = elementIdsOf(read.value);
          } catch (e) {
            if (!(e instanceof StoreError)) throw e;
          }
        }
        if (elements)
          [problem, key] = [nodeProblem(elements, fragment.node), "node"];
      }
      if (!problem && fragment.section !== undefined && got.kind === "doc") {
        body ??= parseDocumentBody(got.r.yaml, documentBodyStart(got.r.yaml));
        [problem, key] = [
          sectionProblem(body.headings, fragment.section),
          "section",
        ];
      }
      // DG-146: `part=` of a document names a part of a research bundle.
      if (!problem && fragment.part !== undefined && got.kind === "doc") {
        body ??= parseDocumentBody(got.r.yaml, documentBodyStart(got.r.yaml));
        [problem, key] = [partProblem(body.parts, fragment.part), "part"];
      }
      if (problem)
        diagnostics.push(
          referenceDiagnostic("ref-missing", "warning", problem, at(key)),
        );
    }
  }
  /**
   * DG-137: the pins a document's Markdown derives, one per distinct ws/ target in order of first
   * use (`referencedTargets`). The first rule that applies: the target's current publication the
   * saver may read (a publication-authority pin); else the target's head the saver may author (a
   * direct pin); else the parent revision's pin of the same reference, kept unchanged; else
   * `ref-missing` at every directive naming it, the same for unknown, trashed and unreadable
   * targets. A readable target of a kind the directive does not take is `ref-invalid`; a direct pin
   * to a private draft in a shared document is `ref-invalid` (publish it first); the document itself
   * is `ref-cycle`; past MAX_DOCUMENT_PINS the first further target is `out-of-range`. Fragment
   * mismatches are warnings. `selections` go through capture's ordinary selection path.
   *
   * DG-145: a Markdown image whose destination is `ws/<id>` (document-assets.mjs) is a use of
   * its target too. The distinct targets are the union of directive and image targets in order
   * of first use (one pin for a target used both ways), under the same rules; each use is
   * checked against the target's kind: an image takes only an Image asset (`imageAccepts`), no
   * directive takes one. Every diagnostic of an image use stands at its `ws/<id>` text. Image
   * targets count toward MAX_DOCUMENT_PINS and have no fragments.
   *
   * DG-331: every `ref-missing` and `ref-invalid` message names its use (`referenceRefusal`:
   * the directive's index and name, or the image, with the reference as written) and the
   * `find` kind that lists what the use may name. A target the saver cannot read that is in
   * the Trash, and whose last publication they could read were it not (the resolver's
   * `withdrawn` rule, `withdrawnTarget`), is `ref-missing` saying so; an unknown and an
   * unreadable target still read the same. `catalogKnows` (a predicate over catalog entry
   * names, the saver's catalog as `document_read_flattened` reads it, or null to skip the
   * check): a `::catalog` line whose entry it does not know is a `ref-missing` warning at its
   * ref, since every reader resolves catalog entries in their own catalog at render.
   *
   * DG-165: `blockTargets` (`[{ blockId, documentId }]`, block-pins.mjs `pinnedBlockFacts`: the
   * diagram view blocks the save pins and the document each draws) makes every `::block`
   * directive naming such a block a use of that target too, as if it were a `::diagram`: the
   * union in order of first use, one pin per target, counting toward MAX_DOCUMENT_PINS, under
   * the same rules. A diagram view takes a diagram or a component (`blockViewAccepts`, else
   * `ref-invalid`); the document itself is `ref-cycle`. Every diagnostic of such a use stands at
   * the `::block` directive's head and names the block and its `ref` (`referenceRefusal`).
   * A block use has no fragments and no override container.
   */
  async function documentReferences(
    memo,
    tx,
    actor,
    state,
    {
      yamlText,
      documentId,
      excludePrivate,
      parentPins,
      parentOverrides = [],
      restoredOverrides = [],
      catalogKnows = null,
      blockTargets = [],
    },
  ) {
    const parsed = parseDocumentBody(yamlText, documentBodyStart(yamlText));
    const parents = new Map(parentPins.map((pin) => [pin.reference, pin]));
    const selections = [],
      kept = [],
      diagnostics = [],
      // DG-138: how this save pins each directive an override row may follow.
      overridePins = new Map();
    let pins = 0,
      overflow = false;
    const report = (code, message, directives) => {
      for (const directive of directives)
        diagnostics.push(
          referenceDiagnostic(code, "error", message, directive.headRange),
        );
    };
    // DG-331: a missing or invalid reference, per use, with its reference and the finder call.
    const refuse = (code, message, uses) => {
      for (const use of uses)
        diagnostics.push(
          referenceDiagnostic(
            code,
            "error",
            referenceRefusal(message, use),
            use.headRange,
          ),
        );
    };
    // DG-145: the targets of directives and of ws/ images, in order of first use.
    const targets = new Map();
    for (const target of referencedTargets(parsed).documents)
      targets.set(target.documentId, {
        documentId: target.documentId,
        directives: target.directives,
        images: [],
        first: parsed.directives[target.directives[0]].range[0],
      });
    for (const image of documentWorkspaceImages(yamlText, parsed)) {
      const known = targets.get(image.id);
      if (known) {
        known.images.push(image);
        known.first = Math.min(known.first, image.range[0]);
      } else
        targets.set(image.id, {
          documentId: image.id,
          directives: [],
          images: [image],
          first: image.range[0],
        });
    }
    // DG-165: the ::block directives showing a diagram view block, by the target it draws.
    const viewOf = new Map(
      (Array.isArray(blockTargets) ? blockTargets : []).map((b) => [
        b.blockId,
        b.documentId,
      ]),
    );
    if (viewOf.size)
      for (const { blockId, directives: indexes } of referencedBlocks(parsed)) {
        const id = viewOf.get(blockId);
        if (!id) continue;
        const at = parsed.directives[indexes[0]].range[0];
        const known = targets.get(id);
        if (known) {
          (known.blocks ??= []).push(...indexes);
          known.first = Math.min(known.first, at);
        } else
          targets.set(id, {
            documentId: id,
            directives: [],
            images: [],
            blocks: [...indexes],
            first: at,
          });
      }
    // Uses as `report` and `refuse` take them: a directive by its head (and its index), an
    // image by its `ws/<id>` text.
    const imageUses = (images, reference) =>
      images.map(({ range }) => ({ image: true, reference, headRange: range }));
    const directiveUse = (index) => ({
      index,
      directive: parsed.directives[index],
      headRange: parsed.directives[index].headRange,
    });
    // DG-165: a ::block directive showing a diagram view block, at its head.
    const blockUse = (index, reference) => ({
      ...directiveUse(index),
      view: reference,
    });
    for (const target of [...targets.values()].sort(
      (a, b) => a.first - b.first,
    )) {
      const directives = target.directives.map((i) => parsed.directives[i]),
        reference = `ws/${target.documentId}`,
        blockUses = (target.blocks ?? []).map((i) => blockUse(i, reference)),
        uses = [
          ...target.directives.map(directiveUse),
          ...imageUses(target.images, reference),
          ...blockUses,
        ];
      // A ::block use names the block and its ref, as every block use does.
      const plainUses = [
        ...target.directives.map(directiveUse),
        ...imageUses(target.images, reference),
      ];
      if (target.documentId === documentId) {
        report("ref-cycle", REFERENCE_MESSAGES.self, plainUses);
        refuse("ref-cycle", REFERENCE_MESSAGES.self, blockUses);
        continue;
      }
      if (pins >= MAX_DOCUMENT_PINS) {
        if (!overflow) {
          report("out-of-range", REFERENCE_MESSAGES.tooMany, plainUses);
          refuse("out-of-range", REFERENCE_MESSAGES.tooMany, blockUses);
        }
        overflow = true;
        continue;
      }
      const got = await readableTarget(
        memo,
        tx,
        actor,
        state,
        target.documentId,
        { parentId: documentId },
      );
      if (got) {
        const accepted = directives.filter((d) =>
          directiveAccepts(d, got.d.kind),
        );
        for (const i of target.directives)
          if (!accepted.includes(parsed.directives[i]))
            refuse("ref-invalid", wrongKindMessage(parsed.directives[i]), [
              directiveUse(i),
            ]);
        const images = imageAccepts(got.d.kind) ? target.images : [];
        if (!images.length)
          refuse(
            "ref-invalid",
            REFERENCE_MESSAGES.wrongKind.image,
            imageUses(target.images, reference),
          );
        const views = blockViewAccepts(got.d.kind) ? blockUses : [];
        if (!views.length)
          refuse(
            "ref-invalid",
            REFERENCE_MESSAGES.wrongKind.diagramView,
            blockUses,
          );
        if (!accepted.length && !images.length && !views.length) continue;
        if (
          excludePrivate &&
          got.p === null &&
          got.d.visibility === "private"
        ) {
          refuse("ref-invalid", REFERENCE_MESSAGES.publishFirst, uses);
          continue;
        }
        pins++;
        selections.push({ kind: got.kind, reference, source: got.source });
        if (got.kind === "diagram")
          for (const i of target.directives)
            if (accepted.includes(parsed.directives[i]))
              overridePins.set(i, {
                revisionId: got.r.id,
                yamlText: got.r.yaml,
              });
        await fragmentWarnings(accepted, got, diagnostics);
        continue;
      }
      const prior = parents.get(reference);
      if (prior) {
        pins++;
        kept.push(structuredClone(prior));
        if (prior.kind === "diagram")
          for (const i of target.directives)
            overridePins.set(i, { kept: true });
        continue;
      }
      refuse(
        "ref-missing",
        (await trashedTarget(tx, actor, state, target.documentId))
          ? REFERENCE_MESSAGES.trashed
          : REFERENCE_MESSAGES.missing,
        uses,
      );
    }
    // DG-331: a ::catalog line is checked against the saver's catalog (a warning: readers
    // resolve it in their own catalog when they read the document).
    if (typeof catalogKnows === "function")
      for (const [index, directive] of parsed.directives.entries()) {
        if (directive.ref?.form !== "catalog") continue;
        if (catalogKnows(directive.ref.ref.slice("catalog/".length))) continue;
        diagnostics.push(
          referenceDiagnostic(
            "ref-missing",
            "warning",
            referenceRefusal(REFERENCE_MESSAGES.catalogMissing, {
              index,
              directive,
            }),
            directive.attributeRanges?.ref?.value ?? directive.headRange,
          ),
        );
      }
    // DG-138: the override bases this revision records (document-overrides.mjs).
    const hashes = overrideSourceHashes(content);
    const overrides = await deriveOverrideBases({
      containers: overrideContainers(yamlText, parsed),
      pins: overridePins,
      parentRows: parentOverrides,
      matchRows: restoredOverrides,
      hashes: (...args) =>
        hashes(...args).catch((cause) => {
          throw new StoreError("unavailable", { cause });
        }),
    });
    return { selections, kept, diagnostics, overrides };
  }
  /**
   * DG-260: the pins a profile file (a project) derives from its ws/
   * references (profile-descriptor.mjs `references`, one per distinct target
   * in table order), under the rules of its key table (RS-23 contract §2):
   * a readable target the saver may read (publication first, then head, as
   * documentReferences) of a kind the role takes, not of an excluded kind,
   * in the profile's folder or below it for a `below` role, and a Markdown
   * document with the role's front matter `kind` for `releases`; each
   * failure is `ref-invalid` naming the key path. A target the saver cannot
   * read keeps the parent revision's pin of the same reference, else is
   * `ref-missing` ("`<path>` names a document you cannot read, or none.").
   * The file itself is `ref-cycle`; a direct pin to a private draft in a
   * shared file is `ref-invalid`. Malformed references are the inspector's
   * own diagnostics and pin nothing.
   */
  async function profileReferences(
    memo,
    tx,
    actor,
    state,
    { kind, yamlText, documentId, folderId, excludePrivate, parentPins },
  ) {
    const { references } = inspectProfileDescriptor(kind, yamlText);
    const rules = profileReferenceRules(kind);
    const messages = profileMessages(kind);
    const product = kind === "product";
    const parents = new Map(parentPins.map((pin) => [pin.reference, pin]));
    const selections = [],
      kept = [],
      diagnostics = [];
    // DG-256 (RS-22 §3): a product's `children` entry that is no direct
    // sub-product is a warning on the saved revision and pins nothing.
    let severity = "error";
    const report = (message, code = "ref-invalid") =>
      diagnostics.push(referenceDiagnostic(code, severity, message));
    let pins = 0;
    // The inspector lists each reference as written (`ws/<uuid>`).
    for (const { id: reference, role, path } of references) {
      const rule = rules[role],
        id = wsDocumentId(reference);
      severity = rule.children ? "warning" : "error";
      if (id === documentId) {
        report(messages.self(path), "ref-cycle");
        continue;
      }
      if (pins >= MAX_DOCUMENT_PINS) {
        report(REFERENCE_MESSAGES.tooMany, "out-of-range");
        break;
      }
      const got = await readableTarget(memo, tx, actor, state, id);
      if (got) {
        // DG-256 (RS-22 §3): a product's defaults and gallery sit below it
        // but not inside a sub-product's folder, its children are the
        // product files of direct child folders, its icon is an SVG image
        // and a diagram illustration is of kind illustration.
        let below = false;
        if (rule.below && folderId)
          if (product) {
            const place = await tx.products.placeBelow(
              got.d.folderId,
              folderId,
            );
            below = place === "below" ? true : place === "sub" ? "sub" : false;
          } else below = await tx.projects.isBelow(got.d.folderId, folderId);
        const problem = profileTargetProblem(
          rule,
          path,
          {
            kind: got.d.kind,
            below,
            text: got.r.yaml,
            directChild: rule.children
              ? folderId !== null &&
                got.d.folderId !== folderId &&
                (await tx.folders.get(got.d.folderId)).parentId === folderId
              : undefined,
            svg:
              product && role === "icon" && got.d.kind === "image"
                ? (got.r.planned?.svg ?? (await tx.products.linksSvg(got.r.id)))
                : undefined,
            illustration:
              product && role === "illustration" && got.d.kind === "diagram"
                ? yamlKindOf(got.r.yaml) === "illustration"
                : undefined,
          },
          messages,
        );
        // DG-331: each refusal also quotes the reference and names the finder call.
        if (problem) {
          report(profileRefusal(problem, reference, rule.targets));
          continue;
        }
        if (
          excludePrivate &&
          got.p === null &&
          got.d.visibility === "private"
        ) {
          report(
            profileRefusal(
              messages.publishFirst(path),
              reference,
              rule.targets,
            ),
          );
          continue;
        }
        pins++;
        selections.push({ kind: got.kind, reference, source: got.source });
        continue;
      }
      const prior = parents.get(reference);
      if (prior) {
        pins++;
        kept.push(structuredClone(prior));
        continue;
      }
      report(
        profileRefusal(messages.missing(path), reference, rule.targets),
        "ref-missing",
      );
    }
    return { selections, kept, diagnostics, overrides: [] };
  }
  /**
   * DG-288 part b (RS-26 study 3): the pins a story derives from the items its `story:` envelope
   * names (story-references.mjs: shared sections and asset scenes), one per distinct target in
   * order of first use, under documentReferences' rules: a readable target (publication first,
   * then the head the saver may author) of the kind each use takes, else the parent revision's
   * pin of the same reference, else `ref-missing` (unknown, trashed and unreadable alike). A
   * use of another kind is `ref-invalid`; a link to the story itself `ref-cycle` (reported
   * once: the instance tree's L-312 for it is dropped; a cycle through other stories is that
   * tree's L-312, `storySections`); a direct pin to a
   * private draft in a shared story `ref-invalid`; past MAX_DOCUMENT_PINS `out-of-range`. A
   * shared section its pinned source lacks is a warning. Every message is the server's own.
   */
  async function storyReferences(
    memo,
    tx,
    actor,
    state,
    { yamlText, documentId, excludePrivate, parentPins },
  ) {
    const parents = new Map(parentPins.map((pin) => [pin.reference, pin]));
    const selections = [],
      kept = [],
      diagnostics = [];
    const report = (code, message, severity = "error") =>
      diagnostics.push(referenceDiagnostic(code, severity, message));
    // DG-331: a missing or invalid reference, per use, naming the scene or section, the
    // reference as written and the finder call, at that reference's text.
    const lineStarts = [0];
    for (let i = 0; i < yamlText.length; i++)
      if (yamlText[i] === "\n") lineStarts.push(i + 1);
    const storyUseRange = (use, documentId) => {
      if (!Number.isInteger(use.line) || use.line < 1) return undefined;
      const from = yamlText.indexOf(
        `ws/${documentId}`,
        lineStarts[use.line - 1] ?? yamlText.length,
      );
      if (from < 0) return undefined;
      const end = /[\s"'\]},]/.exec(yamlText.slice(from));
      return [from, end ? from + end.index : yamlText.length];
    };
    const refuse = (code, message, uses, documentId) => {
      for (const use of uses)
        diagnostics.push(
          referenceDiagnostic(
            code,
            "error",
            storyRefusal(message, use, documentId),
            storyUseRange(use, documentId),
          ),
        );
    };
    let pins = 0,
      overflow = false;
    for (const target of storyReferenceTargets(yamlText)) {
      const reference = `ws/${target.documentId}`;
      if (target.documentId === documentId) {
        report("ref-cycle", STORY_SELF_MESSAGE);
        continue;
      }
      if (pins >= MAX_DOCUMENT_PINS) {
        if (!overflow) report("out-of-range", REFERENCE_MESSAGES.tooMany);
        overflow = true;
        continue;
      }
      const got = await readableTarget(
        memo,
        tx,
        actor,
        state,
        target.documentId,
        { parentId: documentId },
      );
      if (got) {
        const accepted = target.uses.filter((u) =>
          storyUseAccepts(u.use, got.kind),
        );
        for (const u of target.uses)
          if (!accepted.includes(u))
            refuse(
              "ref-invalid",
              STORY_WRONG_KIND[u.use],
              [u],
              target.documentId,
            );
        if (!accepted.length) continue;
        if (
          excludePrivate &&
          got.p === null &&
          got.d.visibility === "private"
        ) {
          refuse(
            "ref-invalid",
            REFERENCE_MESSAGES.publishFirst,
            accepted,
            target.documentId,
          );
          continue;
        }
        pins++;
        selections.push({ kind: got.kind, reference, source: got.source });
        const linked = accepted.filter(
          (u) => u.use === "section" && u.fragment,
        );
        if (linked.length) {
          const ids = storyLinkIds(got.r.yaml);
          for (const u of linked)
            if (ids && !ids.has(u.fragment))
              report("ref-missing", STORY_SECTION_MISSING, "warning");
        }
        continue;
      }
      const prior = parents.get(reference);
      if (prior) {
        pins++;
        kept.push(structuredClone(prior));
        continue;
      }
      refuse(
        "ref-missing",
        REFERENCE_MESSAGES.missing,
        target.uses,
        target.documentId,
      );
    }
    return { selections, kept, diagnostics, overrides: [] };
  }
  function compilerInputs(root, facts) {
    // DG-572: a diagram the same restore writes has no stored pins yet, only derived ones.
    if (root.planned) return structuredClone(root.planned.inputs);
    const list = new Map(),
      seen = new Set();
    function put(v) {
      const k = v.reference,
        prior = list.get(k);
      if (prior && canonicalMetadata(prior) !== canonicalMetadata(v))
        throw new StoreError("invalid-input");
      list.set(k, v);
    }
    function visit(r) {
      if (seen.has(r.id)) return;
      seen.add(r.id);
      for (const pin of r.dependencies) {
        if (pin.kind !== "diagram") throw new StoreError("unavailable");
        const child = facts.revisions[pin.revisionId];
        if (!child || child.documentId !== pin.documentId)
          throw new StoreError("unavailable");
        exactSource(child.yaml);
        put({
          kind: "diagram",
          reference: normalizeDiagramReference(pin.reference),
          documentId: child.documentId,
          revisionId: child.id,
          yamlText: child.yaml,
        });
        visit(child);
      }
      for (const s of r.catalogSnapshots) put(dependency(s));
    }
    visit(root);
    return [...list.values()];
  }
  /**
   * DG-129, DG-297: the person's own catalog files (anywhere in their Personal area), by slot.
   * In their own diagrams these take the place of the Public file for that slot.
   */
  async function ownSlots(tx, actor, state) {
    const read = await boundedMetadata(tx, c, state, (r) =>
      r.catalogs.readOwnCatalogDocuments({
        tenantId: c.settings.tenantId,
        ownerId: actor.id,
        maxDepth: c.settings.limits.maxFolderDepth - 1,
        maxDocuments: 192,
      }),
    );
    if (!read.complete) throw new StoreError("capacity-exceeded");
    return new Map(
      read.documents.map((d) => [
        slotOf(d.descriptor.role, d.descriptor.vendor),
        d,
      ]),
    );
  }
  /** The overlay the catalog derivations take: the own files' exact head texts. */
  async function ownOverlay(tx, actor, state, own) {
    if (!own?.size) return null;
    const sources = [],
      key = [];
    for (const slot of own.values()) {
      const got = await selected(
        tx,
        actor,
        state,
        {
          type: "revision",
          documentId: slot.documentId,
          revisionId: slot.headRevisionId,
        },
        "catalog",
      );
      sources.push({
        role: slot.descriptor.role,
        vendor: slot.descriptor.vendor,
        yamlText: got.r.yaml,
      });
      key.push(`${slot.documentId}:${slot.headRevisionId}`);
    }
    return { key: key.join(","), sources };
  }
  /**
   * DG-129: the catalog files of the person's "Mine" view, each `{ role, vendor, documentId,
   * revisionId, publicationId, title, text }`: `own` (their own catalog files in Personal, head
   * texts) and `shared` (catalog files in folders shared with them that they may read, one per
   * slot, the newest change first; a file they may not read is left out, never named). A file read
   * through its publication has the title recorded with that publication.
   */
  async function personalCatalog(tx, actor, state) {
    const own = [];
    for (const slot of (await ownSlots(tx, actor, state)).values()) {
      const got = await selected(
        tx,
        actor,
        state,
        {
          type: "revision",
          documentId: slot.documentId,
          revisionId: slot.headRevisionId,
        },
        "catalog",
      );
      own.push({
        ...slot.descriptor,
        documentId: slot.documentId,
        revisionId: slot.headRevisionId,
        publicationId: got.d.publicationId ?? null,
        title: got.d.title ?? null,
        text: got.r.yaml,
      });
    }
    const read = await boundedMetadata(tx, c, state, (r) =>
      r.catalogs.readSharedCatalogCandidates({
        tenantId: c.settings.tenantId,
        subjectId: actor.id,
        objectId: actor.objectId,
        groupIds: Array.isArray(actor.groupIds) ? actor.groupIds : [],
        maxDepth: c.settings.limits.maxFolderDepth - 1,
        maxDocuments: 192,
      }),
    );
    const taken = new Set(own.map((s) => slotOf(s.role, s.vendor))),
      shared = [],
      hidden = (error) =>
        error?.name === "StoreError" &&
        ["forbidden", "not-found"].includes(error.code);
    for (const candidate of read.documents) {
      const key = slotOf(
        candidate.descriptor.role,
        candidate.descriptor.vendor,
      );
      if (taken.has(key)) continue;
      // Contributors read the head; a folder reader reads the published version only; anything
      // else is left out without a trace.
      let d, r, title;
      try {
        const f = await load(tx, actor, state, "document.read", {
          kind: "document",
          id: candidate.documentId,
        });
        // `document.read` also allows a folder reader a head that is the published revision. A
        // rename leaves that head in place, so only draft access gives the document's own title.
        requireAuthoring(f, actor, state.now, candidate.documentId);
        d = f.documents[candidate.documentId];
        r = f.revisions[d.headRevisionId];
        title = d.title ?? null;
      } catch (error) {
        if (!hidden(error)) throw error;
        if (candidate.publicationId === null) continue;
        try {
          const f = await load(tx, actor, state, "publication.read", {
              kind: "publication",
              id: candidate.publicationId,
            }),
            p = f.publications[candidate.publicationId];
          d = f.documents[p.documentId];
          r = f.revisions[p.revisionId];
          // The document's own title may be newer than the publication.
          title = publishedTitle(p.displayMetadata);
        } catch (error) {
          if (!hidden(error)) throw error;
          continue;
        }
      }
      if (d?.id !== candidate.documentId || !assetKind(d.kind)?.catalog || !r)
        continue;
      exactSource(r.yaml);
      taken.add(key);
      shared.push({
        ...candidate.descriptor,
        documentId: d.id,
        revisionId: r.id,
        publicationId: d.publicationId ?? null,
        title,
        text: r.yaml,
      });
    }
    return { own, shared, complete: read.complete };
  }
  /**
   * The registration slots a capture binds, for `descriptors`. A source the request supplies for
   * the registered holder keeps that holder; otherwise the person's own file replaces it (their
   * own overlay), and a catalog-entry candidate is bound to its own target.
   */
  async function effectiveSlots(
    tx,
    state,
    descriptors,
    { own = null, candidate = null, supplied = [] } = {},
  ) {
    const read = await boundedMetadata(tx, c, state, (r) =>
      r.catalogs.readRegistrationSlots({
        tenantId: c.settings.tenantId,
        descriptors: structuredClone(descriptors),
        maxSlots: 192,
      }),
    );
    const suppliedTargets = new Map(
      supplied.map((source) => [
        slotOf(source.descriptor.role, source.descriptor.vendor),
        source.authority?.type === "publication"
          ? source.authority.targetDocumentId
          : source.documentId,
      ]),
    );
    return read.slots.map((slot) => {
      const key = slotOf(slot.descriptor.role, slot.descriptor.vendor);
      if (
        candidate &&
        key === slotOf(candidate.descriptor.role, candidate.descriptor.vendor)
      )
        return slot.documentId === candidate.targetDocumentId
          ? slot
          : {
              descriptor: slot.descriptor,
              documentId: candidate.targetDocumentId,
              generation: null,
            };
      const mine = own?.get(key);
      if (
        !mine ||
        (slot.documentId !== null &&
          suppliedTargets.get(key) === slot.documentId)
      )
        return slot;
      return {
        descriptor: slot.descriptor,
        documentId: mine.documentId,
        generation: null,
      };
    });
  }
  /**
   * The source a completion selects for a bound slot: the person's own file at its head, the
   * Public file at its current publication (its head while it has none), or null when the
   * person may not read it.
   */
  async function slotSource(tx, actor, state, slot, own, memo) {
    const key = JSON.stringify(["slot", slot.documentId]);
    if (!memo.has(key))
      memo.set(key, slotSourceOf(tx, actor, state, slot, own, memo));
    return memo.get(key);
  }
  async function slotSourceOf(tx, actor, state, slot, own, memo) {
    const mine = own?.get(slotOf(slot.descriptor.role, slot.descriptor.vendor));
    if (mine?.documentId === slot.documentId)
      return {
        type: "revision",
        documentId: mine.documentId,
        revisionId: mine.headRevisionId,
      };
    try {
      const f = await load(tx, actor, state, "reference.read", {
        kind: "document",
        id: slot.documentId,
      });
      const d = f.documents[slot.documentId];
      const source = d.publicationId
        ? { type: "publication", publicationId: d.publicationId }
        : {
            type: "revision",
            documentId: slot.documentId,
            revisionId: d.headRevisionId,
          };
      // A revision needs authoring rights; a reader without them sees the reference as missing.
      await selectedOnce(memo, tx, actor, state, source, "catalog");
      return source;
    } catch (e) {
      if (!(e instanceof StoreError)) throw e;
      return null;
    }
  }
  /** Catalog references a diagram pin's closure already resolves (its own snapshots). */
  function providedReferences(revision, facts) {
    return compilerInputs(
      {
        id: `${revision.id}:dependencies`,
        dependencies: revision.dependencies,
        catalogSnapshots: [],
      },
      facts,
    )
      .filter((input) => input.kind === "catalog")
      .map((input) => input.reference);
  }
  async function capture(
    tx,
    {
      actor,
      state,
      selections,
      additions,
      inherited,
      candidate,
      completion,
      overlay = false,
      references,
      catalogKnows = null,
      folderId = null,
    },
  ) {
    if (selections !== undefined) selections = structuredClone(selections);
    // DG-137: a kind whose pins follow its references (a Markdown document) names no pins,
    // built-in or added (DG-136's refusal stays): the server derives them from the content
    // below. Such a kind has no catalog completion either.
    const follows =
      assetKind(
        completion
          ? completion.kind
          : inherited?.f.documents[inherited.r.documentId]?.kind,
      )?.references === "follow";
    if (
      follows &&
      ((Array.isArray(selections) && selections.length > 0) ||
        (Array.isArray(additions) && additions.length > 0))
    )
      throw new StoreError("invalid-input");
    const memo = new Map();
    // DG-129: the person's own catalog files replace the Public ones in their own area.
    // `overlay` may be a function deciding that; it runs only when a catalog slot is needed.
    let ownMemo;
    const ownOf = async () =>
      (ownMemo ??= {
        value: (typeof overlay === "function" ? await overlay() : overlay)
          ? await ownSlots(tx, actor, state)
          : null,
      }).value;
    // Complete only newly used built-ins. Existing snapshots must retain their exact metadata:
    // turning them back into selections would resolve mutable catalog heads again.
    let retainedCapture,
      retainedFrom = null,
      excludePrivate = false,
      derived = null;
    if (
      follows &&
      completion &&
      assetKind(completion.kind)?.format === "profile-descriptor"
    ) {
      // DG-260: a profile file's pins follow its ws/ references
      // (profileReferences); `references.folderId` is the folder it is saved
      // into, by default the inherited document's.
      const self = inherited?.f.documents[inherited.r.documentId];
      excludePrivate =
        references?.excludePrivate ??
        (self ? self.visibility !== "private" : true);
      derived = await profileReferences(memo, tx, actor, state, {
        kind: completion.kind,
        yamlText: completion.yamlText,
        documentId: references?.documentId ?? self?.id ?? null,
        folderId: references?.folderId ?? self?.folderId ?? null,
        excludePrivate,
        parentPins: references?.parentPins ?? inherited?.r.dependencies ?? [],
      });
      selections = structuredClone(derived.selections);
      additions = undefined;
    } else if (
      follows &&
      completion &&
      assetKind(completion.kind)?.format === "story"
    ) {
      // A story pins both its envelope's scenes/sections and its slide-body embeds.
      // Both paths use the existing readable-target policy; historical pins stay immutable.
      const self = inherited?.f.documents[inherited.r.documentId];
      excludePrivate =
        references?.excludePrivate ??
        (self ? self.visibility !== "private" : true);
      const referenceInput = {
        yamlText: completion.yamlText,
        documentId: references?.documentId ?? self?.id ?? null,
        excludePrivate,
        parentPins: references?.parentPins ?? inherited?.r.dependencies ?? [],
      };
      derived = await storyReferences(memo, tx, actor, state, referenceInput);
      const body = await documentReferences(memo, tx, actor, state, {
        ...referenceInput,
        yamlText: storyInlineReferenceText(completion.yamlText),
        catalogKnows,
      });
      // Envelope first, then body order. The same target in both places has one pin,
      // and the combined set (not each syntax separately) shares the 99-target limit.
      const combined = new Map();
      for (const group of [derived, body]) {
        for (const selection of group.selections)
          if (!combined.has(selection.reference))
            combined.set(selection.reference, { selection });
        for (const kept of group.kept)
          if (!combined.has(kept.reference))
            combined.set(kept.reference, { kept });
      }
      derived.diagnostics.push(...body.diagnostics);
      if (combined.size > MAX_DOCUMENT_PINS)
        derived.diagnostics.push(
          referenceDiagnostic(
            "out-of-range",
            "error",
            REFERENCE_MESSAGES.tooMany,
          ),
        );
      const bounded = [...combined.values()].slice(0, MAX_DOCUMENT_PINS);
      derived.selections = bounded.flatMap((entry) =>
        entry.selection ? [entry.selection] : [],
      );
      derived.kept = bounded.flatMap((entry) =>
        entry.kept ? [entry.kept] : [],
      );
      selections = structuredClone(derived.selections);
      additions = undefined;
    } else if (follows && completion) {
      // `references` may name the saved document (`documentId`, for ref-cycle), whether it is
      // shared (`excludePrivate`) and the parent pins a reference the saver cannot read keeps;
      // by default these come from the inherited revision, and a new document is shared.
      const self = inherited?.f.documents[inherited.r.documentId];
      excludePrivate =
        references?.excludePrivate ??
        (self ? self.visibility !== "private" : true);
      derived = await documentReferences(memo, tx, actor, state, {
        yamlText: completion.yamlText,
        documentId: references?.documentId ?? self?.id ?? null,
        excludePrivate,
        parentPins: references?.parentPins ?? inherited?.r.dependencies ?? [],
        // DG-138: the parent rows follow the parent pins: given with them, else the inherited
        // revision's own.
        parentOverrides: references
          ? (references.parentOverrides ?? [])
          : inherited && tx.overrideBases
            ? await tx.overrideBases.list(inherited.r.id)
            : [],
        restoredOverrides: references?.restoredOverrides ?? [],
        // DG-331: the saver's catalog, read before the transaction (content-services.mjs).
        catalogKnows,
        // DG-165: the diagram view blocks this save pins (content-services.mjs).
        blockTargets: references?.blockTargets ?? [],
      });
      selections = structuredClone(derived.selections);
      additions = undefined;
    }
    if (additions !== undefined) {
      // DG-110: pins for newly added ws/ references beside the inherited manifest. Every
      // inherited pin is retained and reproved (the retained capture below); each added
      // source goes through the same `selected` authority as create. Changing an existing
      // pin needs the full `dependencySelections` replacement instead.
      if (
        selections !== undefined ||
        !inherited ||
        !Array.isArray(additions) ||
        additions.length > 99
      )
        throw new StoreError("invalid-input");
      const pinned = new Set(
          inherited.r.dependencies.map((pin) => pin.reference),
        ),
        added = new Set();
      for (const s of additions) {
        validateRequest("DiagramDependencySelection", s);
        const reference = normalizeDiagramReference(s.reference);
        if (pinned.has(reference) || added.has(reference))
          throw new StoreError("invalid-input");
        added.add(reference);
      }
      retainedFrom = inherited;
      selections = structuredClone(additions);
      // A shared document is read by its whole folder: a direct pin to a private document
      // would hide it from everyone but the pin's author.
      excludePrivate =
        inherited.f.documents[inherited.r.documentId]?.visibility !== "private";
    }
    let overlayCatalog;
    const catalogOverlay = async () =>
      (overlayCatalog ??= {
        value: await ownOverlay(tx, actor, state, await ownOf()),
      }).value;
    const loadReleaseDescriptors = async (references, extra = null) => {
      const all = await catalog.releaseContextDescriptors(
        [...new Set(references.map((reference) => reference.split("/")[1]))],
        extra ?? (await catalogOverlay()),
      );
      if (all.length > 192) throw new StoreError("invalid-input");
      return all;
    };
    if (completion && assetKind(completion.kind)?.format === "atlas-dialect") {
      // Engine loading failure is unavailable infrastructure, not a storage failure.
      const used = await content
        .catalogReferencesOf(completion.yamlText)
        .catch((cause) => {
          throw new StoreError("unavailable", { cause });
        });
      // DG-129: an explicit built-in selection (`sources: []`) names a reference without its
      // sources, so it completes like an unselected one against the current catalog.
      const implicit = new Map();
      if (selections !== undefined) {
        if (!Array.isArray(selections) || selections.length > 1000)
          throw new StoreError("invalid-input");
        selections = selections.filter((s) => {
          if (
            s?.kind !== "catalog" ||
            !Array.isArray(s.sources) ||
            s.sources.length
          )
            return true;
          validateRequest("DependencySelection", s);
          if (implicit.has(s.reference)) throw new StoreError("invalid-input");
          implicit.set(s.reference, s);
          return false;
        });
      }
      // References a pinned diagram's closure already resolves keep that resolution: one
      // compile resolves each reference once.
      const provided = new Set();
      const retainable =
        additions !== undefined || selections === undefined ? inherited : null;
      if (retainable)
        for (const reference of providedReferences(retainable.r, retainable.f))
          provided.add(reference);
      for (const s of selections ?? [])
        if (s?.kind === "diagram") {
          const got = await selectedOnce(
            memo,
            tx,
            actor,
            state,
            s.source,
            "diagram",
          );
          for (const v of compilerInputs(got.r, got.f))
            if (v.kind === "catalog") provided.add(v.reference);
        }
      // Only references the text uses are looked up, so text without one needs no catalog.
      const known = used.length
        ? await catalog.builtInReferences(await catalogOverlay())
        : new Set();
      let strip = false,
        added = [];
      const registeredSelections = [];
      for (;;) {
        const covered = new Set([
          ...(selections ?? [])
            .filter((s) => s?.kind === "catalog")
            .map((s) => s.reference),
          ...(retainable && !strip
            ? retainable.r.catalogSnapshots.flatMap(
                (s) => s.requestedReferences,
              )
            : []),
          ...provided,
        ]);
        const wanted = builtInCompletion({
          used: [...used, ...implicit.keys()],
          covered,
          known,
          registered: new Set(),
        });
        added = wanted;
        registeredSelections.length = 0;
        if (!wanted.length) break;
        // A registered source shadows the release catalog for its slot, so a reference whose
        // closure is registered selects the registered sources; the browser never sends them.
        const slots = await effectiveSlots(
          tx,
          state,
          await loadReleaseDescriptors(wanted),
          { own: await ownOf() },
        );
        // DG-129: retained snapshots bound to other holders (built-ins from before the catalog
        // became documents, or a since-replaced own file) cannot share one registration
        // snapshot with the new ones: the whole catalog part of the manifest is pinned again.
        const before = new Map(
          (retainable?.r.manifest?.registrationSnapshot?.slots ?? []).map(
            (slot) => [
              slotOf(slot.descriptor.role, slot.descriptor.vendor),
              slot.documentId,
            ],
          ),
        );
        if (
          !strip &&
          retainable &&
          slots.some((slot) => {
            const key = slotOf(slot.descriptor.role, slot.descriptor.vendor);
            return before.has(key) && before.get(key) !== slot.documentId;
          })
        ) {
          strip = true;
          continue;
        }
        const slotsOf = new Map(
          slots.map((slot) => [
            slotOf(slot.descriptor.role, slot.descriptor.vendor),
            slot,
          ]),
        );
        added = builtInCompletion({
          used: wanted,
          covered,
          known: new Set(wanted),
          registered: new Set(
            slots
              .filter((slot) => slot.documentId !== null)
              .map((slot) =>
                slotOf(slot.descriptor.role, slot.descriptor.vendor),
              ),
          ),
        });
        for (const reference of wanted.filter((r) => !added.includes(r))) {
          const sources = [];
          let complete = true;
          for (const d of await loadReleaseDescriptors([reference])) {
            const slot = slotsOf.get(slotOf(d.role, d.vendor));
            if (!slot || slot.documentId === null) continue;
            const source = await slotSource(
              tx,
              actor,
              state,
              slot,
              await ownOf(),
              memo,
            );
            if (!source) {
              // Not readable by this author: leave the reference to the compiler's ref-missing.
              complete = false;
              break;
            }
            sources.push({
              descriptor: structuredClone(slot.descriptor),
              source,
            });
          }
          if (complete && sources.length)
            registeredSelections.push({ kind: "catalog", reference, sources });
        }
        break;
      }
      const completed = new Set([
        ...added,
        ...registeredSelections.map((s) => s.reference),
      ]);
      const reopened = [...implicit.values()].filter(
        (s) => !completed.has(s.reference),
      );
      if (strip) {
        // Keep the inherited diagram pins; the catalog snapshots are replaced by completion.
        retainedFrom = {
          f: retainable.f,
          r: {
            ...retainable.r,
            catalogSnapshots: [],
            manifest: {
              ...retainable.r.manifest,
              registrationSnapshot: null,
              catalogSnapshots: [],
            },
          },
        };
      }
      if (added.length || registeredSelections.length || reopened.length) {
        if (selections === undefined) {
          if (!inherited) throw new StoreError("invalid-input");
          retainedFrom ??= inherited;
          selections = [];
        }
        selections = [
          ...selections,
          ...reopened,
          ...added.map((reference) => ({
            kind: "catalog",
            reference,
            sources: [],
          })),
          ...registeredSelections,
        ];
      }
    }
    if (retainedFrom && selections !== undefined)
      retainedCapture = await capture(tx, {
        actor,
        state,
        inherited: retainedFrom,
        candidate,
      });
    const dependencies = [],
      inputs = new Map(),
      sources = new Map(),
      requests = [],
      descriptors = new Map(),
      documentIds = new Set();
    const addDescriptor = (d) => descriptors.set(canonicalMetadata(d), d);
    addDescriptor(descriptor("hierarchy", null));
    const addVendor = (v) => {
      addDescriptor(descriptor("vendor", v));
      addDescriptor(descriptor("parts", v));
    };
    if (candidate?.descriptor.vendor) addVendor(candidate.descriptor.vendor);
    if (candidate) addDescriptor(candidate.descriptor);
    function put(v) {
      const prior = inputs.get(v.reference);
      if (prior && canonicalMetadata(prior) !== canonicalMetadata(v)) {
        // DG-280: one drawing has one entry per catalog name. Two linked diagrams saved on
        // either side of a catalog change pin the same entry differently: invalid content
        // naming the entry, not a bare invalid request.
        if (v.kind === "catalog" && prior.kind === "catalog")
          throw new CatalogRefusal([
            refusal(
              typeof completion?.yamlText === "string"
                ? completion.yamlText
                : "",
              [v.reference],
              "the diagrams this one links pin different versions of this catalog entry (one was saved before a catalog change, one after). Link versions that pin the same one, or save the older linked diagram again with sources: [] for this reference to use the current Public/Catalog, and link that version.",
            ),
          ]);
        throw new StoreError("invalid-input");
      }
      inputs.set(v.reference, v);
    }
    let manifest = {
      version: 2,
      registrationSnapshot: null,
      catalogSnapshots: [],
    };
    const selectedSources = [];
    if (selections === undefined) {
      if (!inherited) throw new StoreError("invalid-input");
      dependencies.push(...structuredClone(inherited.r.dependencies));
      manifest = structuredClone(inherited.r.manifest);
      // A document's pins are no compiler input (DG-137).
      if (!follows)
        for (const v of compilerInputs(inherited.r, inherited.f)) put(v);
      for (const [id] of Object.entries(inherited.f.documents))
        documentIds.add(id);
      // Independently reproves each retained source, including unused pins. Historical
      // registrations remain captured and are not compared to today's global registry.
      for (const pin of [
        ...dependencies,
        ...inherited.r.catalogSnapshots.flatMap((s) => s.sources),
      ]) {
        const source =
          pin.authority.type === "publication"
            ? {
                type: "publication",
                publicationId: pin.authority.publicationId,
              }
            : {
                type: "revision",
                documentId: pin.documentId,
                revisionId: pin.revisionId,
              };
        const pinKind = [
          "diagram",
          "doc",
          "image",
          "project",
          "story",
          "product",
          "chart",
          // DG-539: a story's whiteboard scene (migration 141).
          "whiteboard",
        ].includes(pin.kind)
          ? pin.kind
          : "catalog";
        let got;
        try {
          got = await selectedOnce(memo, tx, actor, state, source, pinKind);
        } catch (e) {
          // DG-137: a document keeps a pin its saver cannot read, unchanged and unproven by
          // them, as a derived save keeps the parent's pin. DG-301 (owner decision
          // 2026-11-01): so does a diagram; its compiler inputs come from the inherited
          // facts above, and the kept pin is reported nowhere.
          if (e instanceof StoreError && !INFRASTRUCTURE.has(e.code)) continue;
          throw e;
        }
        if (
          got.r.documentId !== pin.documentId ||
          got.r.id !== pin.revisionId ||
          unhash(got.r.contentHash) !== unhash(pin.contentHash)
        )
          throw new StoreError("not-found");
        selectedSources.push({
          source,
          kind: pinKind,
          valid: got.r.valid,
          hash: got.r.contentHash,
          documentId: got.r.documentId,
          revisionId: got.r.id,
          descriptor: got.d.catalogSource,
        });
        for (const id of Object.keys(got.f.documents)) documentIds.add(id);
        if (candidate && pinKind === "catalog") {
          const d = got.d.catalogSource;
          addDescriptor(d);
          if (d.vendor) addVendor(d.vendor);
          sources.set(canonicalMetadata(d), {
            documentId: got.r.documentId,
            revisionId: got.r.id,
            descriptor: d,
            yamlText: got.r.yaml,
            contentHash: got.r.contentHash,
            authority: got.authority,
          });
        }
      }
    } else {
      if (!Array.isArray(selections) || selections.length > 1000)
        throw new StoreError("invalid-input");
      const references = new Set();
      for (const s of selections) {
        // DG-137: a document's derived selections are diagram-shaped, under the target's own
        // source kind (`diagram`, `doc`, DG-145's `image` or DG-260's `project`); a client
        // never sends one.
        if (
          follows &&
          ![
            "diagram",
            "doc",
            "image",
            "project",
            "story",
            "product",
            "chart",
            // DG-539: a story's whiteboard scene (migration 141).
            "whiteboard",
          ].includes(s?.kind)
        )
          throw new StoreError("invalid-input");
        validateRequest(
          "DependencySelection",
          follows ? { ...s, kind: "diagram" } : s,
        );
        const reference =
          s.kind === "catalog"
            ? s.reference
            : normalizeDiagramReference(s.reference);
        if (references.has(reference)) throw new StoreError("invalid-input");
        references.add(reference);
        if (s.kind === "catalog") {
          requests.push(s.reference);
          addVendor(s.reference.split("/")[1]);
        }
        for (const item of s.kind === "catalog"
          ? s.sources
          : [{ source: s.source }]) {
          const got = await selectedOnce(
            memo,
            tx,
            actor,
            state,
            item.source,
            s.kind,
          );
          if (
            excludePrivate &&
            s.kind !== "catalog" &&
            got.p === null &&
            got.d.visibility === "private"
          )
            throw new StoreError("invalid-input");
          for (const id of Object.keys(got.f.documents)) documentIds.add(id);
          selectedSources.push({
            source: structuredClone(item.source),
            kind: s.kind,
            selectionReference: s.kind === "catalog" ? s.reference : null,
            valid: got.r.valid,
            hash: got.r.contentHash,
            documentId: got.r.documentId,
            revisionId: got.r.id,
            descriptor: got.d.catalogSource,
          });
          if (s.kind !== "catalog") {
            dependencies.push({
              kind: s.kind,
              reference,
              documentId: got.r.documentId,
              revisionId: got.r.id,
              contentHash: got.r.contentHash,
              authority: got.authority,
            });
            // A document's pins are no compiler input: its inspection takes none.
            if (!follows) {
              put({
                kind: "diagram",
                reference,
                documentId: got.r.documentId,
                revisionId: got.r.id,
                yamlText: got.r.yaml,
              });
              for (const v of compilerInputs(got.r, got.f)) put(v);
            }
          } else {
            if (
              canonicalMetadata(item.descriptor) !==
              canonicalMetadata(got.d.catalogSource)
            )
              throw new StoreError("invalid-input");
            const source = {
              documentId: got.r.documentId,
              revisionId: got.r.id,
              descriptor: item.descriptor,
              yamlText: got.r.yaml,
              contentHash: got.r.contentHash,
              authority: got.authority,
            };
            const k = canonicalMetadata(item.descriptor),
              prior = sources.get(k);
            if (prior && canonicalMetadata(prior) !== canonicalMetadata(source))
              throw new StoreError("invalid-input");
            sources.set(k, source);
            addDescriptor(item.descriptor);
            if (item.descriptor.vendor) addVendor(item.descriptor.vendor);
          }
        }
      }
      // DG-137: the parent's pins of references this saver cannot read, kept unchanged. They
      // need no lock: revisions are never updated or deleted (immutable_record), the foreign key
      // keeps the pinned revision, and check_dependency_source re-proves its hash and kind on insert.
      if (derived) dependencies.push(...structuredClone(derived.kept));
    }
    // Catalog candidate needs current contextual slots even when its ordinary manifest is inherited.
    let namespace = null;
    if (candidate || requests.length) {
      // DG-103: built-in resolution needs the hierarchy and the icon vendors of the requested
      // vendors' release parts, so the snapshot establishes exactly those slots.
      if (requests.length)
        for (const d of await loadReleaseDescriptors(requests))
          addDescriptor({ ...d });
      if (candidate?.descriptor.vendor) {
        // DG-129: a candidate is checked in its vendor's context as its own text defines it.
        const base = await catalogOverlay(),
          text = completion?.yamlText,
          { role, vendor } = candidate.descriptor;
        const extra =
          typeof text === "string"
            ? {
                key: `${base?.key ?? ""}|candidate:${hashContent(text)}`,
                sources: [
                  ...(base?.sources ?? []).filter(
                    (s) => s.role !== role || s.vendor !== vendor,
                  ),
                  { role, vendor, yamlText: text },
                ],
              }
            : null;
        const context = await catalog.releaseContextDescriptors(
          [vendor],
          extra ?? base,
        );
        if (context.length > 192) throw new StoreError("invalid-input");
        for (const d of context) addDescriptor({ ...d });
      }
      const slots = await effectiveSlots(tx, state, [...descriptors.values()], {
        own: await ownOf(),
        candidate,
        supplied: [...sources.values()],
      });
      if (candidate)
        for (const slot of slots) {
          // DG-129: every other registered holder in the candidate's context is supplied, at
          // the source a completion would select; a stale retained one is replaced.
          if (
            slot.documentId === null ||
            slotOf(slot.descriptor.role, slot.descriptor.vendor) ===
              slotOf(candidate.descriptor.role, candidate.descriptor.vendor)
          )
            continue;
          const key = canonicalMetadata(slot.descriptor),
            have = sources.get(key);
          if (
            have &&
            (have.authority?.type === "publication"
              ? have.authority.targetDocumentId
              : have.documentId) === slot.documentId
          )
            continue;
          const source = await slotSource(
            tx,
            actor,
            state,
            slot,
            await ownOf(),
            memo,
          );
          if (!source) {
            sources.delete(key);
            continue;
          }
          const got = await selectedOnce(
            memo,
            tx,
            actor,
            state,
            source,
            "catalog",
          );
          sources.set(key, {
            documentId: got.r.documentId,
            revisionId: got.r.id,
            descriptor: got.d.catalogSource,
            yamlText: got.r.yaml,
            contentHash: got.r.contentHash,
            authority: got.authority,
          });
          selectedSources.push({
            source,
            kind: "catalog",
            selectionReference: null,
            valid: got.r.valid,
            hash: got.r.contentHash,
            documentId: got.r.documentId,
            revisionId: got.r.id,
            descriptor: got.d.catalogSource,
          });
          for (const id of Object.keys(got.f.documents)) documentIds.add(id);
        }
      namespace = registrationNamespace(slots);
    } else if (selections !== undefined) namespace = registrationNamespace([]);
    // DG-222: a story compiles against the publication of the template its front
    // matter names (the `template-version` it pins, DG-547: or the theme package version its
    // `package-version` pins, else the highest of the major its current
    // publication recorded, else the latest) that the saver may read.
    let presentationTemplate;
    if (completion && assetKind(completion.kind)?.format === "story") {
      // DG-321 D2: with the template the story's current publication recorded (same-major
      // follow; resolveTemplate applies it only while the story names that template).
      const front = presentationFront(completion.yamlText);
      // DG-611: a story that names no design (or `follow`) compiles against the nearest folder's
      // design system, else (DG-329) the tenant's default. `folderId` is the folder a new story
      // is created in; a saved one is where it lies.
      const storyFolderId = front.name
        ? null
        : (references?.folderId ??
          inherited?.f.documents[inherited.r.documentId]?.folderId ??
          folderId);
      const fromFolder = storyFolderId
        ? await folderTemplate(tx, storyFolderId)
        : null;
      const defaultName = front.name
        ? null
        : (fromFolder?.name ??
          (await defaultTemplateName(tx, c.settings.tenantId)));
      const query = {
        ...front,
        name: front.name ?? defaultName,
        approved: await approvedTemplateVersion(
          tx,
          references?.documentId ?? inherited?.r.documentId ?? null,
        ),
      };
      const found =
        fromFolder ??
        (await resolveTemplate(tx, {
          ...query,
          readable: readablePublication(tx, actor, state),
        }));
      presentationTemplate = {
        query,
        defaulted: defaultName !== null,
        // DG-611: the folder whose design system supplied the story design, else null.
        folderId: fromFolder ? storyFolderId : null,
        publicationId: found?.publicationId ?? null,
        manifest: found?.manifest ?? null,
        // DG-547: the theme package version the template resolved through (null: none), for
        // the compiler's `package-version` pin check.
        package: found?.package
          ? { name: found.package.name, version: found.package.version }
          : null,
        // DG-224: the slide-body embed targets the references stage checks (L-301..L-303).
        embeds: await storyEmbeds(tx, actor, state, {
          yamlText: completion.yamlText,
          documentId: references?.documentId ?? inherited?.r.documentId ?? null,
          memo,
          saving: true,
        }),
        // DG-294: the linked-section sources the section instance tree reads (L-312, L-314,
        // L-501..L-504).
        sections: await storySections(tx, actor, state, {
          yamlText: completion.yamlText,
          documentId: references?.documentId ?? inherited?.r.documentId ?? null,
          memo,
        }),
      };
    }
    return {
      ...(presentationTemplate ? { presentationTemplate } : {}),
      // DG-178: a Markdown document's decorations are checked against the tenant's current
      // design pieces, as the client checks them. The piece log is read only for a text that
      // names a decoration (or an unknown text), so other saves touch no design table.
      ...(follows &&
      (typeof completion?.yamlText !== "string" ||
        completion.yamlText.includes("::decoration"))
        ? {
            // DG-569: the pieces of the document's own design first (its theme chain), so a
            // piece that design's theme sets is current whatever the tenant default theme is.
            designSlugs: await currentDesignSlugs(
              tx,
              c.settings.tenantId,
              typeof completion?.yamlText === "string"
                ? {
                    subject: {
                      kind: "doc",
                      data: subjectData("doc", completion.yamlText) ?? {},
                    },
                    readable: readablePublication(tx, actor, state),
                  }
                : undefined,
            ),
          }
        : {}),
      // DG-323: a front matter's `design` is checked against the tenant's published document
      // designs (one statement per save, only for a text that may name one); with none
      // published yet, the release's names stay the list.
      ...(follows &&
      typeof tx.designRecords?.publishedDocumentDesignTexts === "function" &&
      (typeof completion?.yamlText !== "string" ||
        mayNameDocumentDesign(completion.yamlText))
        ? await (async () => {
            const names = await documentDesignNames(tx, actor, state);
            return names ? { designNames: names } : {};
          })()
        : {}),
      dependencies,
      manifest,
      inputs: [...inputs.values()],
      sources: [...sources.values()],
      requestedReferences: requests,
      namespace,
      selectedSources,
      documentIds: [...documentIds].sort(),
      retained: selections === undefined,
      ...(retainedCapture ? { retainedCapture } : {}),
      referenceDiagnostics: derived?.diagnostics ?? [],
      // DG-138: a document revision's override bases (revision_override_bases).
      overrideBases: derived?.overrides ?? [],
      candidate: structuredClone(candidate ?? null),
      // The recheck reads the own files again only when this capture bound a slot.
      overlay:
        ownMemo !== undefined || namespace?.slots?.length
          ? (await ownOf()) !== null
          : false,
    };
  }
  async function inspect(
    captured,
    { kind, yamlText, schemaVersion, retiredIds = [], previousText },
  ) {
    exactSource(yamlText);
    const p = structuredClone(captured);
    const repin =
      "Give dependencySelections explicitly to repin, for example sources: [] for each catalog reference to use the current Public/Catalog.";
    let inspection,
      resolving = false;
    try {
      if (!p.retained && p.requestedReferences.length) {
        resolving = true;
        const resolved = await catalog.inspectCatalogSources({
          sources: p.sources,
          registrationSnapshot: p.namespace,
          requestedReferences: p.requestedReferences,
        });
        resolving = false;
        if (!resolved.valid)
          throw new CatalogRefusal(catalogRefusals(resolved, p, yamlText));
        const outside = [];
        for (const selected of p.selectedSources.filter(
          (s) => s.kind === "catalog" && s.selectionReference,
        )) {
          const required = resolved.selectionContexts.find(
            (context) =>
              context.namespace === selected.selectionReference.split("/")[1],
          )?.requiredDescriptors;
          if (
            !required?.some(
              (d) =>
                canonicalMetadata(d) === canonicalMetadata(selected.descriptor),
            )
          )
            outside.push(
              refusal(
                yamlText,
                [selected.selectionReference],
                `${sourceName(selected.descriptor)} is pinned for it but is not part of its catalog context${required ? `, which is ${required.map(sourceName).join(", ")}` : ""}. Remove that source from its dependencySelections entry.`,
              ),
            );
        }
        if (outside.length) throw new CatalogRefusal(outside);
        p.manifest = manifestFromCatalogInspection(resolved);
        for (const entry of resolved.dependencyEntries) {
          const prior = p.inputs.find((v) => v.reference === entry.reference);
          if (prior && canonicalMetadata(prior) !== canonicalMetadata(entry))
            throw new CatalogRefusal([
              refusal(
                yamlText,
                [entry.reference],
                "its catalog entry resolves differently from another dependency in the same save. Pin every catalog reference to the same catalog sources.",
              ),
            ]);
          if (!prior) p.inputs.push(entry);
        }
        p.catalogInspection = resolved;
      } else if (!p.retained)
        p.manifest = {
          version: 2,
          registrationSnapshot: p.namespace,
          catalogSnapshots: [],
        };
      if (p.retainedCapture) {
        const retained = p.retainedCapture;
        // Preserve historical registration evidence. A conflicting namespace or dependency
        // needs an explicit repin; adding a protocol must never silently replace old content.
        const slots = new Map();
        for (const slot of [
          ...(retained.manifest.registrationSnapshot?.slots ?? []),
          ...(p.manifest.registrationSnapshot?.slots ?? []),
        ]) {
          const key = canonicalMetadata(slot.descriptor);
          const prior = slots.get(key);
          if (prior && prior.documentId !== slot.documentId)
            throw new CatalogRefusal([
              refusal(
                yamlText,
                p.requestedReferences,
                `the document's current catalog pins and Public/Catalog now name different files for ${sourceName(slot.descriptor)}. ${repin}`,
              ),
            ]);
          slots.set(key, slot);
        }
        const snapshots = new Map();
        for (const snapshot of [
          ...retained.manifest.catalogSnapshots,
          ...p.manifest.catalogSnapshots,
        ]) {
          const prior = snapshots.get(snapshot.reference);
          if (prior) {
            const { requestedReferences: before, ...oldPin } = prior;
            const { requestedReferences: after, ...newPin } = snapshot;
            if (canonicalMetadata(oldPin) !== canonicalMetadata(newPin))
              throw new CatalogRefusal([
                refusal(
                  yamlText,
                  [snapshot.reference],
                  `its pinned catalog entry differs from the one this save resolves. ${repin}`,
                ),
              ]);
            prior.requestedReferences = [...new Set([...before, ...after])];
          } else snapshots.set(snapshot.reference, structuredClone(snapshot));
        }
        p.manifest = {
          version: 2,
          registrationSnapshot: registrationNamespace([...slots.values()]),
          catalogSnapshots: [...snapshots.values()],
        };
        for (const input of retained.inputs) {
          const prior = p.inputs.find((v) => v.reference === input.reference);
          if (prior && canonicalMetadata(prior) !== canonicalMetadata(input))
            throw new CatalogRefusal([
              refusal(
                yamlText,
                [input.reference],
                `its pinned dependency differs from the one this save resolves. ${repin}`,
              ),
            ]);
          if (!prior) p.inputs.push(input);
        }
        p.dependencies.push(...retained.dependencies);
        p.selectedSources.push(...retained.selectedSources);
        p.documentIds = [
          ...new Set([...p.documentIds, ...retained.documentIds]),
        ].sort();
        delete p.retainedCapture;
      }
      // The repository refuses a snapshot it cannot store; refuse it here first, by name, so
      // validation and a save agree (the catalog tile once failed only when written).
      if (p.manifest?.version === 2 && p.manifest.catalogSnapshots.length) {
        const slots = new Map(
          p.manifest.registrationSnapshot.slots.map((slot) => [
            JSON.stringify([slot.descriptor.role, slot.descriptor.vendor]),
            slot.documentId,
          ]),
        );
        const unstorable = p.manifest.catalogSnapshots.flatMap((snapshot) => {
          const problem = catalogSnapshotProblem(snapshot, slots);
          return problem
            ? [
                refusal(
                  yamlText,
                  [
                    snapshot.requestedReferences?.find((r) =>
                      yamlText.includes(r),
                    ) ?? snapshot.reference,
                  ],
                  `Atlas cannot store its catalog snapshot: ${problem}.`,
                ),
              ]
            : [];
        });
        if (unstorable.length) throw new CatalogRefusal(unstorable);
        // DG-280: the manifest-wide pin agreement addManifest and the policy apply.
        const disagreement = catalogPinsProblem(p.manifest.catalogSnapshots);
        if (disagreement) {
          const snapshot = p.manifest.catalogSnapshots.find(
            (s) => s?.reference === disagreement.reference,
          );
          throw new CatalogRefusal([
            refusal(
              yamlText,
              [
                snapshot?.requestedReferences?.find((r) =>
                  yamlText.includes(r),
                ) ??
                  disagreement.reference ??
                  "catalog",
              ],
              `Atlas cannot store its catalog snapshot: ${disagreement.problem}.`,
            ),
          ]);
        }
      }
      if (assetKind(kind)?.format === "atlas-catalog") {
        if (!p.candidate) throw new StoreError("invalid-input");
        // Candidate validation has no invented self revision and cannot create a manifest.
        inspection = await catalog.inspectCatalogSources({
          sources: p.sources,
          registrationSnapshot: p.namespace,
          requestedReferences: [],
          candidate: {
            ...p.candidate,
            yamlText,
            contentHash: hashContent(yamlText),
          },
        });
        inspection = {
          ...inspection,
          supported: true,
          ok: inspection.valid,
          issues: inspection.diagnostics,
          dialectVersion: null,
        };
      } else {
        inspection = await content.inspectContent({
          kind,
          yamlText,
          dependencies: p.inputs,
          presentationTemplate: p.presentationTemplate
            ? {
                manifest: p.presentationTemplate.manifest,
                embeds: p.presentationTemplate.embeds,
                sections: p.presentationTemplate.sections,
                defaulted: p.presentationTemplate.defaulted,
                package: p.presentationTemplate.package ?? null,
              }
            : null,
          ...(p.designSlugs ? { designSlugs: p.designSlugs } : {}),
          ...(p.designNames ? { designNames: p.designNames } : {}),
          ...(retiredIds.length ? { retiredIds } : {}),
          // DG-584: a table save's head source, whose column keys it keeps.
          ...(typeof previousText === "string" ? { previousText } : {}),
        });
        // The recheck compares the publication, never the manifest again.
        if (p.presentationTemplate) {
          delete p.presentationTemplate.manifest;
          delete p.presentationTemplate.embeds;
          delete p.presentationTemplate.sections;
        }
      }
    } catch (e) {
      if (e instanceof StoreError) throw e;
      if (e instanceof TypeError && resolving)
        throw new CatalogRefusal([
          refusal(
            yamlText,
            p.requestedReferences,
            "Atlas could not resolve the catalog sources these references need. Check each reference with find (verb catalog), and each pinned source against its Public/Catalog file.",
          ),
        ]);
      if (e instanceof TypeError) throw new StoreError("invalid-input");
      throw new StoreError("unavailable");
    }
    p.inspection = inspection;
    const schemaMatches =
      schemaVersion === undefined ||
      schemaVersion ===
        (assetKind(kind)?.schemaVersion ?? inspection.dialectVersion);
    const sourceValidity = p.selectedSources.every(
      (source) => source.valid === true,
    );
    p.valid = inspection.canPublish === true && schemaMatches && sourceValidity;
    const { scoped, own: sectionDiagnostics } =
      inspectionDiagnostics(inspection);
    p.diagnostics = scoped;
    if (inspection.canPublish && (!schemaMatches || !sourceValidity))
      p.diagnostics.push(
        mapScopedDiagnostic({
          severity: "error",
          stage: "compatibility",
          message: "The selected content failed validation.",
        }),
      );
    // DG-137: a document's reference diagnostics carry the server's own fixed messages (never
    // content of a target); any error makes the content invalid.
    // DG-294: so do a story's section findings (`inspectionDiagnostics`).
    const referenceDiagnostics = p.referenceDiagnostics ?? [];
    delete p.referenceDiagnostics;
    p.diagnostics.push(
      ...sectionDiagnostics,
      ...referenceDiagnostics.map(projectDiagnostic),
    );
    if (
      [...sectionDiagnostics, ...referenceDiagnostics].some(
        (d) => d.severity === "error",
      )
    )
      p.valid = false;
    if (kind === "story") p.diagnostics = storedFindings(p.diagnostics);
    if (p.diagnostics.length > 1000) throw new StoreError("capacity-exceeded");
    p.fingerprint = hashMetadata({
      version: 1,
      bytes: yamlText,
      schemaVersion: schemaVersion ?? null,
      dependencies: p.dependencies,
      manifest: p.manifest,
      sources: p.selectedSources,
      namespace: p.namespace,
      candidate: p.candidate,
      ...(p.overrideBases?.length ? { overrideBases: p.overrideBases } : {}),
      ...(p.presentationTemplate
        ? { presentationTemplate: p.presentationTemplate.publicationId }
        : {}),
    });
    const handle = Object.freeze({});
    handles.set(handle, p);
    return handle;
  }
  async function recheck(tx, { actor, state, prepared }) {
    const p = handles.get(prepared);
    if (!p) throw new StoreError("invalid-input");
    const memo = new Map();
    for (const s of p.selectedSources) {
      const got = await selectedOnce(memo, tx, actor, state, s.source, s.kind);
      if (
        got.r.documentId !== s.documentId ||
        got.r.id !== s.revisionId ||
        got.r.contentHash !== s.hash ||
        canonicalMetadata(got.d.catalogSource) !==
          canonicalMetadata(s.descriptor) ||
        Object.keys(got.f.documents).some((id) => !p.documentIds.includes(id))
      )
        throw new StoreError("precondition-failed");
    }
    // DG-222: the template publication a story compiled against is still the one it
    // resolves to (a template published meanwhile needs a new inspection).
    if (p.presentationTemplate) {
      const found = p.presentationTemplate.folderId
        ? await folderTemplate(tx, p.presentationTemplate.folderId)
        : await resolveTemplate(tx, {
            ...p.presentationTemplate.query,
            readable: readablePublication(tx, actor, state),
          });
      if (
        (found?.publicationId ?? null) !== p.presentationTemplate.publicationId
      )
        throw new StoreError("precondition-failed");
    }
    if (p.namespace) {
      const slots = await effectiveSlots(
        tx,
        state,
        p.namespace.slots.map((s) => s.descriptor),
        {
          own: p.overlay ? await ownSlots(tx, actor, state) : null,
          candidate: p.candidate,
          supplied: p.sources,
        },
      );
      if (
        canonicalMetadata(registrationNamespace(slots)) !==
        canonicalMetadata(p.namespace)
      ) {
        const refusal = new StoreError("precondition-failed");
        namespaceRefusals.add(refusal);
        throw refusal;
      }
    }
    return p;
  }
  return {
    capture,
    inspect,
    recheck,
    selected,
    /**
     * DG-572, the operator restore and import only (restore-services.mjs, import-services.mjs;
     * managed-boundary.test.mjs keeps every other caller out): what `state` may pin beyond the
     * actor's own rights. An import passes `planned` only.
     * - `trusted`: the ids of stored documents whose only reader is also the only reader of the
     *   text being restored, or that belong to the document it is the text of. Their head is
     *   pinned without the operator's rights; nobody reads more through it.
     * - `planned`: by document id, the documents the same run writes with this one, each
     *   `{ d, r }` shaped as the facts a stored one has (`r.planned`: its compiler `inputs` and,
     *   for an image, `svg`).
     * The writing transaction's `recheck` reads the same, so it needs the same call.
     */
    restoring(state, { trusted = new Set(), planned = new Map() } = {}) {
      restores.set(state, { trusted, planned });
    },
    /**
     * DG-572: the diagram pins of a restored diagram's text: one selection per `ws/<id>` it
     * names that the actor may pin. A create gets these from its client; a backup has none.
     */
    async diagramSelections(tx, { actor, state, yamlText, excludePrivate }) {
      const used = await content.wsReferencesOf(yamlText).catch((cause) => {
        throw new StoreError("unavailable", { cause });
      });
      const memo = new Map(),
        selections = [];
      for (const reference of new Set(used)) {
        const id = wsDocumentId(reference);
        if (!id) continue;
        const got = await readableTarget(memo, tx, actor, state, id);
        if (got?.kind !== "diagram") continue;
        if (excludePrivate && !got.p && got.d.visibility === "private")
          continue;
        selections.push({ kind: "diagram", reference, source: got.source });
      }
      return selections;
    },
    storyEmbeds,
    storySections,
    load,
    readablePublication,
    documentDesignNames,
    compilerInputs,
    personalCatalog,
    /**
     * DG-129: whether content in `folderId` is in the person's own Personal area, where their own
     * catalog files take the place of the Public ones (the capture's `overlay`).
     */
    async ownArea(tx, actor, state, folderId) {
      const root = await boundedMetadata(tx, c, state, (r) =>
        r.folders.areaRoot({
          tenantId: c.settings.tenantId,
          id: folderId,
          maxDepth: c.settings.limits.maxFolderDepth - 1,
        }),
      );
      return root.personalOwnerId === actor.id;
    },
    get(prepared) {
      const p = handles.get(prepared);
      if (!p) throw new StoreError("invalid-input");
      return structuredClone(p);
    },
    async prepare(input) {
      const captured = await c.store.read(async (tx) =>
        capture(tx, { ...input, state: await c.authenticate(tx, input.actor) }),
      );
      return inspect(captured, input);
    },
  };
}
