import {
  designDraftText,
  SHIPPED_DESIGN_HEADERS,
} from "./design-draft-text.mjs";
import { brandSettingsIn } from "./brand-settings-services.mjs";
import {
  FOLDER_SYSTEM_PUBLIC_RULE,
  brandReading,
  brandSwitch,
  fillColourProblems,
  requireBrandLine,
  requireColoursGone,
} from "./brand-mode.mjs";
import { createHash, randomUUID } from "node:crypto";
import { asChoiceRenameRefusal, StoreError } from "./store-errors.mjs";
import { keepsStoredTitle, shownTitle } from "./shown-title.mjs";
import { SECTION_CODES } from "./story-diagnostics.mjs";
import { storySaveProblems } from "./story-save-problems.mjs";
// DG-212: registers the `history.digest` revision hook.
import "./revision-digest.mjs";
import { requireUuid, closedInput } from "./facts.mjs";
import {
  API_KEY_CREDENTIAL,
  mayChangeDesigns,
  requireDecision,
  createServiceContext,
  validateRequest,
  commandAudit,
} from "./service-context.mjs";
import {
  designDraftDecision,
  draftAccess,
  effectiveDocumentAccess,
} from "./policy.mjs";
import {
  DESIGN_RECORD_KINDS,
  MAX_DESIGN_BATCH,
} from "./repositories/design-records.mjs";
import {
  MAX_PACKAGE_MEMBERS,
  PACKAGE_MEMBER_KINDS,
  isOwnPackageDraft,
  packageMembers,
  packageChecks,
  parsePackage,
  sameChecks,
  withMemberVersions,
  withoutChecks,
} from "./design-packages.mjs";
import {
  IMPORT_EXTRACTORS,
  extractImport,
  importedPackageTexts,
  preparedImportPictures,
} from "./design-import.mjs";
import { convertSetupError } from "./convert-service-client.mjs";
import {
  copiedDesignText,
  copiedNames,
  copiedPackageTexts,
  newPackageTexts,
  tooLongName,
} from "./design-start.mjs";
import {
  declaredStoryDesignName,
  newStoryDesignText,
} from "./story-template-start.mjs";
import { designIdentity } from "./design-resolution.mjs";
import {
  declaredThemeName,
  newThemeText,
  RESERVED_THEME_NAMES,
} from "./theme.mjs";
import { followNameRefusal } from "./design-names.mjs";
import {
  declaredDocumentDesignName,
  newDocumentDesignText,
} from "./document-design.mjs";
import * as tags from "./preconditions.mjs";
import {
  projectAuthoringDocument,
  validateManagedModel,
} from "./projections.mjs";
import {
  createSourceSelection,
  CONTENT_RENDERER,
  exactSource,
  requireAuthoring,
  revisionDto,
  boundedMetadata,
  normalizeDiagramReference,
  namespaceChanged,
} from "./source-selection.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { provenFormTable, refuseNamesChange } from "./form-source-check.mjs";
import {
  MAX_OWNED_CHARTS,
  MAX_WORKBOOK_TABLES,
  OWNED_KIND,
  mayOwn,
  ownedChartRefused,
} from "./owned-charts.mjs";
import { lockDocument, ownedChartsOf } from "./owned-chart-cascade.mjs";
import { readChecks } from "./used-in-services.mjs";
import { rebindAssets } from "../../src/spec/whiteboard-remap.mjs";
import {
  TEMPLATE_KINDS,
  TEMPLATES_SLOT,
  copiedPins,
  filledTemplate,
  placedCopies,
  publishedReading,
  requireNoOwnTable,
  requireNoTable,
  withConverted,
} from "./document-from-template.mjs";
import { catalogLookup } from "./document-flatten.mjs";
import { editComponentLink } from "./component-edit.mjs";
import { ensurePersonalRoot } from "./folder-services.mjs";
import {
  areaSlotsOf,
  catalogPlace,
  mayBePublic,
  claimCatalogSlot,
  placementRefused,
  requireKindsPlaceable,
} from "./catalog-documents.mjs";
import { assetKind, MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";
import { curatedRootSlot } from "./area-slots.mjs";
import { renamesFit } from "./table-define.mjs";
import { tableProblems } from "./table-graph.mjs";
import { createWorkbookServices, templateMixed } from "./workbook-services.mjs";
import { decideTaking } from "./table-downloads.mjs";
import {
  listRenamesFit,
  listsLeft,
  listsOf,
  templateParts,
  withLists,
} from "../../src/spec/table-workbook.mjs";
import { requireYamlBounds } from "./safe-yaml.mjs";
import { createDocumentResolution } from "./document-resolution.mjs";
import { mayHoldOldChart, refusedPlaceholders } from "./chart-history.mjs";
import {
  convertedChart,
  createChartConversionServices,
  leavesRestoredText,
  settled as settledRows,
} from "./chart-conversion-services.mjs";
import { applyProfileSave, planProfileSave } from "./profile-save.mjs";
import { isProfileKind, profileRule } from "./profile-checks.mjs";
import { profilesPlaceable } from "./profile-placement.mjs";
import {
  createDocumentImages,
  fileIntoMedia,
  sourceMediaNames,
  fileMissingPictures,
} from "./asset-services.mjs";
import {
  imageLinkDiagnostics,
  inspectImageDescriptor,
} from "./image-descriptor.mjs";
import { documentFields, withOwner } from "./item-fields.mjs";
import {
  catalogBindingDiagnostic,
  catalogIconDiagnostic,
  freeCatalogBinding,
} from "./product-catalog.mjs";
import { MAX_DOCUMENT_PINS, referenceDiagnostic } from "./document-pins.mjs";
import {
  THEME_ARTWORK_UPLOAD_ACTION,
  themeArtworkDiagnostics,
  themeArtworkHashes,
} from "./theme-artwork-services.mjs";
import { themeFontDiagnostics } from "./theme-font-services.mjs";
import { pinnedBlockFacts } from "./block-pins.mjs";
import {
  highestRetiredIds,
  proveReturnedThings,
  retiredWhiteboardIds,
  returnedWhiteboardThings,
  whiteboardProblem,
} from "./whiteboard-ids.mjs";
import {
  addMissingHeadingIds,
  diagnosticsInSent,
  diagnosticsInStored,
} from "./document-heading-ids.mjs";

/** Rolls back a dry run's transaction after every step of the save ran (`run`). */
class DryRunRollback extends StoreError {
  constructor() {
    super("dry-run");
  }
}
const documentDto = (d, facts = null) =>
  projectAuthoringDocument(documentFields(d, facts));
/**
 * Largest YAML source one saved revision may hold, in UTF-8 bytes. The owner's
 * G-CAPACITY document-size decision (2026-10-03) allows at most 2,097,152
 * bytes; every read, history and snapshot path is bounded at 2,000,000 bytes
 * (`exactSource`, facts and snapshot assembly), so writes enforce that
 * stricter bound to keep every saved revision readable. Raising it to the
 * decided ceiling needs those bounds and the schema's yaml maxLength raised
 * together. It is the largest per-kind limit of the asset-kind registry
 * (asset-kinds.mjs), because a save names no kind before its document is read.
 */
export const MAX_REVISION_SOURCE_BYTES = MAX_ASSET_SOURCE_BYTES;
/**
 * Oversized YAML is refused before schema validation and before any read, so
 * every oversize source is one code: `content-too-large` (HTTP 413). A create
 * names its kind and meets that kind's limit; a save meets the largest one
 * first and its document's kind's limit once the save's read knows the kind.
 */
function requireSourceSize(request) {
  const limit = assetKind(request?.kind)?.maxBytes ?? MAX_REVISION_SOURCE_BYTES;
  if (
    typeof request?.yaml === "string" &&
    (request.yaml.length > limit ||
      Buffer.byteLength(request.yaml, "utf8") > limit)
  )
    throw new StoreError("content-too-large");
  requireYamlBounds(request?.kind, request?.yaml);
}
/**
 * Locks the documents a prepared source read (its pins' facts), in id order, before the
 * recheck that proves them inside the writing transaction, and refreshes the policy state.
 * Shared by every command that writes pins: create, save, and the revisions an import writes.
 */
export async function lockSourceDocuments(c, tx, ids, actor, state) {
  const ordered = [...new Set(ids)].sort(),
    bytes = BigInt(ordered.length) * 36n;
  if (
    ordered.length > Number(state.readBudget.nodes) ||
    bytes > BigInt(state.readBudget.metadataBytes)
  )
    throw new StoreError("capacity-exceeded");
  state.readBudget.metadataBytes = (
    BigInt(state.readBudget.metadataBytes) - bytes
  ).toString();
  await tx.documents.lockIds(ordered);
  await c.refresh(tx, actor, state);
}
/**
 * DG-212: the browser's autosave writes this fixed summary
 * (src/managed/editing/managed-editing.ts); any other save from the editor
 * is an edit.
 */
export const AUTOSAVE_SUMMARY = "Edited in Atlas";
export { designDraftText, SHIPPED_DESIGN_HEADERS };
/**
 * DG-317: the text a create, save or copy stores for `kind`: a Markdown document's id-less
 * headings get their ids (`addMissingHeadingIds`, the editor's id rules; `head` is the text the
 * write replaces), every other character as sent; any other kind, and a text the ids would take
 * past its kind's size limit, stays exactly as sent. `insertions` maps diagnostics between the
 * two (`diagnosticsInSent`, `diagnosticsInStored`). `options` are `addMissingHeadingIds`'
 * (DG-425: a folder publication's deterministic ids).
 */
export function storedHeadingIds(kind, text, head, options) {
  const unchanged = { text, insertions: [] };
  if (assetKind(kind)?.format !== "markdown" || typeof text !== "string")
    return unchanged;
  const added = addMissingHeadingIds(
    text,
    typeof head === "string" ? head : undefined,
    options,
  );
  const limit = assetKind(kind).maxBytes ?? MAX_REVISION_SOURCE_BYTES;
  return added.text.length > limit ||
    Buffer.byteLength(added.text, "utf8") > limit
    ? unchanged
    : added;
}
/** DG-317: a refusal's diagnostics positioned in the text its caller sent. */
function refusedInSent(error, insertions) {
  if (Array.isArray(error?.diagnostics) && insertions?.length)
    error.diagnostics = diagnosticsInSent(error.diagnostics, insertions);
  return error;
}
/** DG-212: the kinds a trusted server caller may ask for. */
const CALLER_KINDS = new Set(["edit", "autosave", "import", "mcp"]);
/** DG-275: prepare-and-commit attempts while a catalog conversion changes the namespace. */
export const NAMESPACE_ATTEMPTS = 3;
function callerKind(kind) {
  if (kind === undefined) return undefined;
  if (!CALLER_KINDS.has(kind)) throw new StoreError("invalid-input");
  return kind;
}
/**
 * DG-343: the idempotency operations of a content create (`create`, `createStory`) and a content
 * save (`save`), keyed in the shared `idempotency_results` store by tenant, actor, operation and
 * key, as an image add or an approval is.
 */
export const CONTENT_CREATE_OPERATION = "content.create";
export const CONTENT_SAVE_OPERATION = "content.save";
/**
 * DG-343: a stored content result, exactly `{ version: 1, documentId }` for a create and
 * `{ version: 1, documentId, revisionId }` for a save; anything else is `unavailable` (503), as a
 * bad image or approval binding is. DG-557: a create from a template also keeps the publication
 * it was made from (`templatePublicationId`), so its replay names the same one.
 */
export function contentBinding(operation, value) {
  const keys =
    operation === CONTENT_SAVE_OPERATION
      ? ["documentId", "revisionId", "version"]
      : operation === CONTENT_CREATE_OPERATION
        ? [
            "documentId",
            ...(value !== null &&
            typeof value === "object" &&
            Object.hasOwn(value, "templatePublicationId")
              ? ["templatePublicationId"]
              : []),
            "version",
          ]
        : null;
  try {
    if (
      !keys ||
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(keys) ||
      value.version !== 1
    )
      throw new StoreError("unavailable");
    for (const key of keys) if (key !== "version") requireUuid(value[key]);
  } catch (cause) {
    throw new StoreError("unavailable", { cause });
  }
  return value;
}
/** DG-212: the stored kind of a save: a restore, the caller's, else by summary. */
function saveKind(input, options) {
  if (options.restoreId !== undefined) return "restore";
  if (options.revisionKind !== undefined) return options.revisionKind;
  return input.summary === AUTOSAVE_SUMMARY ? "autosave" : "edit";
}
/** Transport-independent commands. preparedCommands is trusted internal composition only. */
/**
 * The kinds the internal manifest create makes (createTemplate, createDesign; DG-323; DG-547:
 * a theme package, which the package backfill creates, and since DG-548 a person who starts one).
 */
const DESIGN_CREATE_KINDS = Object.freeze([
  "story-template",
  "theme",
  "document-design",
  "design-package",
]);
/** DG-548: the Design section each kind is published in, and what a refused name calls it. */
const DESIGN_SECTIONS = Object.freeze({
  theme: { slot: "design-themes", noun: "theme", code: "theme-name-taken" },
  "story-template": {
    slot: "design-stories",
    noun: "story design",
    code: "design-name-taken",
  },
  "document-design": {
    slot: "design-documents",
    noun: "document design",
    code: "document-design-name-taken",
  },
  "design-package": {
    slot: "design-themes",
    noun: "theme package",
    code: "design-name-taken",
  },
});
/**
 * DG-611 (lead answer Q5, 2026-12-19): the rule a design system started in a Public folder meets
 * until DG-610 decides whether administrators allow design systems in Public (400).
 */
// DG-610: the constant lives once, in brand-mode.mjs; re-exported for existing importers.
export { FOLDER_SYSTEM_PUBLIC_RULE };
/**
 * DG-611: the rule a private draft of a design system in a folder meets (400). Such a system is
 * changed where it lies and published in place by its owner and editors (review-services.mjs
 * `publishFolderSystem`), and a private copy of it could never be proposed back.
 */
export const FOLDER_SYSTEM_IN_PLACE_RULE = "folder-design-system-in-place";
/**
 * DG-609: the rule a save of a theme package meets when it adds or drops an import's "check this"
 * mark (400); only the confirm request (`confirmDesignChecks`) removes one.
 */
export const IMPORT_CHECKS_RULE = "import-checks-confirm-only";
/** DG-609: the audit action of a confirm of imported values (`confirmDesignChecks`). */
export const CHECKS_CONFIRM_ACTION = "design.checks.confirm";
/**
 * DG-611: whether a folder with area slots `slots` (catalog-documents.mjs `areaSlotsOf`, nearest
 * first) holds design systems in folders: its tree's root is none of the curated roots (Public,
 * Catalog, Design), so it lies in a Personal or team tree, as review-services.mjs
 * `folderSystemPlace` decides.
 */
export const inFolderSystemPlace = (slots) =>
  slots.length > 0 && !curatedRootSlot(slots.at(-1));
/**
 * Whether package document `doc` (`followerCandidates`) is the workspace's (an official system in
 * the Design area), not a person's draft or a design system in a folder. DG-611: a folder system
 * is published too, so a publication no longer tells; where it lies does.
 */
export const inDesignArea = (doc) =>
  doc.designArea === true || doc.slot === DESIGN_SECTIONS.theme.slot;

export function createContentServices(config) {
  const c = createServiceContext(config),
    chartConversion = createChartConversionServices({ store: c.store }),
    preconditions = config.preconditions ?? tags,
    sources = createSourceSelection({ ...config, context: c }),
    resolution = createDocumentResolution({ ...config, context: c, sources }),
    images = createDocumentImages(c),
    prepared = new WeakMap(),
    // Each source read on a budget of its own, as the placements of a board are read.
    ownReads = readChecks({
      ...c,
      load: (tx, a, state, ...rest) =>
        c.load(
          tx,
          a,
          { ...state, readBudget: { ...state.readBudget } },
          ...rest,
        ),
    }),
    // DG-557: refusals of a create whose template was published again since it was prepared.
    templateMoves = new WeakSet(),
    // DG-584: the seam a table copy hands its rows choice to, inside the copy's own write
    // transaction: `copyTableRows({ tx, actor, fromDocumentId, toDocumentId, rows })`, `rows`
    // "with" or "empty", once for every copied table after its document row exists. The row
    // store (wp/DG-584-store) is wired here by the composition; without it a table copy keeps
    // its definition and gets no rows, which is what "empty" asks.
    copyTableRows =
      typeof config.copyTableRows === "function"
        ? config.copyTableRows
        : async () => {},
    // DG-609: the import format table (design-import.mjs `IMPORT_EXTRACTORS`); the composition
    // may hand its own (deliverable D2's PowerPoint and PDF extractors), tests a stub.
    importExtractors = config.importExtractors ?? IMPORT_EXTRACTORS,
    // DG-609: the picture step of an import (`importPictures` unless a test passes a spy).
    storeImportedPictures =
      typeof config.storeImportedPictures === "function"
        ? config.storeImportedPictures
        : importPictures,
    // DG-609 D5: a PDF import's convert service (DG-388, convert-service-client.mjs
    // `createConvertService`), the one the composition hands the file import. Without it a
    // PDF import is the setup refusal every import feature answers (503 convert-unavailable).
    convertFile =
      typeof config.convertService?.convert === "function"
        ? (file, options) => config.convertService.convert(file, options)
        : async () => {
            throw convertSetupError();
          };
  // DG-258: whether the release draws icon `name` (a catalog entry without
  // a file key); without the engine (unit wiring) only the files count.
  let icons;
  const shippedIcon =
    typeof config.loadEngine === "function"
      ? async (name) =>
          (icons ??= Promise.resolve()
            .then(config.loadEngine)
            .then((engine) => new Set(engine.ICON_NAMES))
            .catch((error) => {
              icons = undefined;
              throw error;
            })).then((set) => set.has(name) && !name.startsWith("custom/"))
      : undefined;
  /**
   * DG-331: the saver's catalog as a predicate over entry names (`catalogLookup`, as
   * `document_read_flattened` resolves a ::catalog line), so a save warns about a ::catalog
   * line naming no entry instead of the reader meeting "[Part not available.]". Read before the
   * save's transaction, through `config.catalogEntries({ actor })` (composition.mjs: the hosted
   * catalog services' entries-only `readEntries` in the "mine" view), only for a text holding
   * "::catalog"; a dry run and its save each read it once. Null, and no check, without that
   * seam or when the catalog or the store refuses the read (a CatalogError or StoreError:
   * refused, unavailable, over the read budget): the check is skipped, advice that never
   * refuses a save on its own. Any other error (a programming or engine failure) propagates
   * and fails the save.
   */
  async function catalogCheck(actor, yaml) {
    if (
      typeof config.catalogEntries !== "function" ||
      typeof yaml !== "string" ||
      !yaml.includes("::catalog")
    )
      return null;
    let entries;
    try {
      entries = await config.catalogEntries({ actor });
    } catch (error) {
      if (["CatalogError", "StoreError"].includes(error?.name)) return null;
      throw error;
    }
    if (!Array.isArray(entries)) return null;
    const lookup = catalogLookup(entries);
    return (name) => lookup(name) !== undefined;
  }
  /**
   * DG-137 D5: a document's include budgets (cycle, depth, embeds, resolved
   * bytes), resolved as the saver from the pins this capture just derived;
   * added to the capture's reference diagnostics before inspection.
   */
  async function withBudgets(
    tx,
    actor,
    state,
    captured,
    documentId,
    kind,
    text,
    { embeds = true, available = [], ownPictures = false } = {},
  ) {
    // DG-328: a theme, created or saved (every save passes here once), names
    // only artwork pictures the tenant holds (its theme artwork store, or a
    // frozen DG-178 picture); any other hash makes the revision invalid, so
    // a shared theme refuses the save.
    if (kind === "theme")
      captured.referenceDiagnostics.push(
        ...(await themeArtworkDiagnostics(tx, {
          tenantId: c.settings.tenantId,
          text,
          // DG-609 D5: an import's pictures, put by the start's own transaction.
          available,
        })),
        // DG-549: its typefaces' warnings (a file not held, a damaged file).
        ...(await themeFontDiagnostics(tx, {
          tenantId: c.settings.tenantId,
          text,
        })),
      );
    // DG-536: a new whiteboard owns no picture yet, so each image object it
    // names is refused (a save derives them: prepareSave). DG-557: a copy of a
    // template takes the template's pictures (`ownPictures`).
    if (
      documentId === null &&
      assetKind(kind)?.format === "whiteboard" &&
      !ownPictures
    )
      captured.referenceDiagnostics.push(
        ...(
          await images.derive(tx, actor, state, {
            documentId: null,
            format: "whiteboard",
            text,
            sourceBytes: 0,
          })
        ).diagnostics,
      );
    // DG-260: a profile file (a project) follows its references too, but
    // has no includes or images: these budgets are a Markdown document's.
    if (
      assetKind(kind)?.references !== "follow" ||
      assetKind(kind)?.format !== "markdown"
    )
      return captured;
    if (embeds)
      captured.referenceDiagnostics.push(
        ...(await resolution.saveDiagnostics(tx, actor, state, {
          documentId,
          text,
          pins: captured.dependencies,
          existing: captured.referenceDiagnostics,
        })),
      );
    // DG-139 step 5: a new document has no staged or earlier images, so
    // each image it names is refused (a save derives them: prepareSave).
    if (documentId === null)
      captured.referenceDiagnostics.push(
        ...(
          await images.derive(tx, actor, state, {
            documentId: null,
            text,
            sourceBytes: 0,
          })
        ).diagnostics,
      );
    return captured;
  }
  async function authorized(
    tx,
    actor,
    state,
    action,
    resource,
    operation = {},
  ) {
    return sources.load(tx, actor, state, action, resource, operation);
  }
  async function head(
    tx,
    actor,
    state,
    documentId,
    action = "document.write",
    operation = {},
  ) {
    const f = await authorized(
        tx,
        actor,
        state,
        action,
        { kind: "document", id: documentId },
        operation,
      ),
      d = f.documents[documentId];
    if (assetKind(d.kind)?.catalog && d.visibility === "shared")
      c.decide(f, actor, state.now, "catalog.write", {
        kind: "document",
        id: documentId,
        revisionId: d.headRevisionId,
      });
    return { f, d, r: f.revisions[d.headRevisionId] };
  }
  /**
   * DG-610: audits the revision just written as `document` when it switches the brand mode (front
   * matter `brand: off` added or removed), by the actor, in this transaction. `before` is the text
   * it follows, or null for a new document or copy: one written off brand is one such row.
   */
  async function auditBrandSwitch(
    tx,
    { actor, kind, before, after, document, requestId },
  ) {
    const action = brandSwitch(kind, before, after);
    if (!action) return;
    await tx.audit.append({
      actorId: actor.id,
      action,
      resourceId: document.id,
      resourceVersion: String(document.version),
      requestId,
      details: { revisionId: document.headRevisionId },
    });
  }
  /**
   * DG-137: refused invalid content. A document's refusal carries its reference errors (the
   * server's fixed messages at the saver's own directives), as a refused catalog save carries
   * its catalog diagnostics; nothing else is attached. DG-294: a story's refusal also carries
   * its section instance tree's errors (a link cycle with its path, too deep a nesting, an
   * undeclared input, a disconnected section), which only the server finds: they need the
   * linked sources as the saver reads them, and a cycle through a part the saver may not read
   * names none of it (story-compile.mjs `compileStorySections`). Its problems in plain words,
   * each naming its slide, go with it (`storySaveProblems`).
   */
  function invalidContent(kind, data) {
    const error = new StoreError("invalid-content");
    if (["follow", "none"].includes(assetKind(kind)?.references)) {
      const diagnostics = data.diagnostics.filter(
        (d) =>
          d.severity === "error" &&
          (d.stage === "dependency" ||
            (kind === "story" && Object.hasOwn(SECTION_CODES, d.code))),
      );
      if (diagnostics.length) error.diagnostics = diagnostics;
    }
    // The saver's own text's problems in plain words, for the refusal's message.
    if (kind === "story") {
      const problems = storySaveProblems(data.inspection);
      if (problems.length) error.storyProblems = problems;
    }
    // DG-610: a diagram's names a colour where a fill name belongs. Of any other error it only
    // says that there is one.
    if (kind === "diagram") {
      const problems = fillColourProblems(
        data.inspection,
        data.diagnostics.filter((d) => d.severity === "error").length,
      );
      if (problems.length) error.storyProblems = problems;
    }
    // DG-533: a whiteboard's refusal names each problem in the dialect's own words (a capacity
    // diagnostic names its limit), the place it is at first.
    // DG-554: a chart's refusal too, each problem at its field (`marks[2].value: …`).
    // DG-584: a table's too, each problem at its field (`columns[2].key: …`).
    // DG-587: and a workbook's. DG-590: and a form's.
    if (
      ["whiteboard", "chart", "table", "workbook", "form"].includes(
        assetKind(kind)?.format,
      )
    ) {
      const problems = (data.inspection?.issues ?? [])
        .filter((issue) => issue.severity === "error")
        .map((issue) => whiteboardProblem(issue));
      // DG-536: and each picture the board does not own, at its object.
      if (assetKind(kind)?.format === "whiteboard")
        problems.push(...(error.diagnostics ?? []).map(whiteboardProblem));
      if (problems.length) error.storyProblems = problems;
    }
    return error;
  }
  /**
   * DG-145: the content hash of the image object `id`, which an Image asset
   * may link: an existing, validated object of an image media type
   * (`not-found` when there is none, `invalid-input` for another type).
   * asset_objects rows are immutable, so a check in the read that prepares a
   * create still holds when the write re-reads it.
   */
  async function imageObjectHash(tx, id) {
    requireUuid(id);
    const object = await tx.assets.get(id);
    if (
      object.status !== "validated" ||
      typeof object.contentType !== "string" ||
      !object.contentType.startsWith("image/")
    )
      throw new StoreError("invalid-input");
    return object.contentHash;
  }
  /**
   * DG-145: the link diagnostics of an Image asset revision whose descriptor
   * is `text` and which links the image objects `ids` (always exactly one).
   */
  async function imageLink(tx, text, ids) {
    const hashes = [];
    for (const id of ids) hashes.push(await imageObjectHash(tx, id));
    return imageLinkDiagnostics(inspectImageDescriptor(text).asset, hashes);
  }
  /**
   * DG-574: where a create puts its document, decided: the folder it names, or
   * for a chart made in a document, story or whiteboard (`parentDocumentId`)
   * that parent, which the caller must be allowed to change. The chart takes
   * the parent's folder, owner and visibility.
   */
  async function createPlace(tx, actor, state, input, contentValidated) {
    const parentId = input.parentDocumentId ?? null;
    if (parentId === null)
      return {
        f: await authorized(
          tx,
          actor,
          state,
          "document.create",
          { kind: "folder", id: input.folderId },
          { contentValidated },
        ),
        folderId: input.folderId,
        ownerId: actor.id,
        visibility: "shared",
        parentId,
      };
    const { f, d } = await head(tx, actor, state, parentId);
    if (!mayOwn(d.kind, input.kind)) throw new StoreError("invalid-input");
    return {
      f,
      folderId: d.folderId,
      ownerId: d.ownerId,
      visibility: d.visibility,
      parentId,
    };
  }
  async function prepareCreate(
    { actor, input: request, requestId },
    options = {},
  ) {
    // DG-145: the generic create never creates an Image asset; only the
    // server's own createImage (the promote service's) links its object.
    // DG-260: nor a project file; only createProject (project-services.mjs)
    // makes one, with its folder and its owner's grant. DG-288: nor a story,
    // whose references are followed now; only createStory (DG-227: the
    // POST /api/v1/stories route and the MCP story (verb create)) makes one, and it
    // alone passes `options.story`, which admits the story kind and nothing else.
    // The generic create's refusal of a story names that create
    // (`story-create-elsewhere`, 400 invalid-request); it reads nothing first.
    const story = options.story === true;
    const storyKind = assetKind(request?.kind)?.format === "story";
    if (!story && storyKind) throw new StoreError("story-create-elsewhere");
    if (story !== storyKind) throw new StoreError("invalid-input");
    const template = options.tableTemplate === true;
    if (template && request?.kind !== "workbook")
      throw new StoreError("invalid-input");
    // DG-533: a whiteboard carries no pins yet is created here, from a blank or starter board.
    // DG-554: a chart too, from a starter or a given source. DG-584: a table too, from its
    // given definition; it starts without rows (decision 19). DG-587: a workbook too.
    if (
      (assetKind(request?.kind)?.references === "none" &&
        !["whiteboard", "chart", "table", "workbook", "form"].includes(
          assetKind(request?.kind)?.format,
        )) ||
      assetKind(request?.kind)?.format === "profile-descriptor"
    )
      throw new StoreError("invalid-input");
    requireSourceSize(request);
    // A story's input was validated as CreateStory and completed by createStory; a table
    // template's was built by the server itself (workbook-services.mjs `saveTemplate`). The
    // public create takes no workbook: POST /api/v1/workbooks makes one with its tables.
    const input = structuredClone(
      story || template ? request : validateRequest("CreateDocument", request),
    );
    exactSource(input.yaml);
    // DG-317: a create through the public command stores every heading with its id.
    const ids =
      options.headingIds === true
        ? storedHeadingIds(input.kind, input.yaml)
        : { text: input.yaml, insertions: [] };
    input.yaml = ids.text;
    commandAudit(actor, "document.create", requestId);
    const catalogKnows = await catalogCheck(actor, input.yaml);
    // DG-590: the table a form names, locked with the sources.
    let formTable = null;
    const captured = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        { folderId } = await createPlace(tx, actor, state, input, true);
      // DG-610: a new text is always valid, so its brand line says on or off.
      requireBrandLine(input.kind, input.yaml);
      const { formTableId = null } = await provenFormTable(sources.load, tx, {
        actor,
        state,
        kind: input.kind,
        text: input.yaml,
      });
      formTable = formTableId;
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: input.dependencySelections,
        completion: { kind: input.kind, yamlText: input.yaml },
        overlay: () => sources.ownArea(tx, actor, state, folderId),
        catalogKnows,
        folderId,
        candidate: assetKind(input.kind)?.catalog
          ? {
              documentId: null,
              targetDocumentId: null,
              descriptor: input.catalogSource,
            }
          : null,
      });
      await withBudgets(
        tx,
        actor,
        state,
        captured,
        null,
        input.kind,
        input.yaml,
        { ownPictures: options.template !== undefined },
      );
      withConverted(captured, {
        kind: input.kind,
        text: input.yaml,
        converted: options.template?.converted ?? [],
      });
      return captured;
    });
    const source = await sources.inspect(captured, {
        kind: input.kind,
        yamlText: input.yaml,
        schemaVersion: input.schemaVersion,
      }),
      data = sources.get(source);
    if (!data.valid)
      throw refusedInSent(invalidContent(input.kind, data), ids.insertions);
    // DG-557: checked with the template's own charts, stored with their copies.
    if (options.template) {
      if (
        data.dependencies.length + options.template.converted.length >
        MAX_DOCUMENT_PINS
      )
        throw ownedChartRefused("template-old-chart");
      input.yaml = placedCopies(await config.loadEngine(), {
        kind: input.kind,
        text: input.yaml,
        ids: options.template.copyIds,
      }).text;
    }
    // DG-201: a Markdown folder import allocates its documents' ids before it
    // writes their text, so links between them resolve in one first revision.
    if (options.documentId !== undefined) requireUuid(options.documentId);
    const handle = Object.freeze({});
    prepared.set(handle, {
      type: "create",
      actorId: actor.id,
      sessionId: actor.sessionId,
      input: structuredClone(input),
      requestId,
      source,
      formTable,
      documentId: options.documentId,
      revisionKind: options.revisionKind ?? "edit",
      insertions: ids.insertions,
      policyMutation: false,
      // A catalog entry may register its slot (claimCatalogSlot): the registry lock, no policy
      // change (DG-275).
      registry: assetKind(input.kind)?.catalog === true,
      ...(options.template
        ? { template: options.template, assetIds: options.template.assetIds }
        : {}),
    });
    return handle;
  }
  /**
   * DG-557: the template `templateDocumentId` as the caller reads it: its current publication,
   * and each chart it owns at that chart's current publication, never a draft of either. `text`
   * and `converted` are that publication as its readers see it (`publishedReading`). Whoever
   * may not read it gets `not-found`; a reader is told in plain words that it is no template, is
   * not published, or has a chart that takes its numbers from a table.
   */
  async function readTemplate(tx, actor, state, templateDocumentId, kind) {
    const { d } = await ownReads.readAccess(
      tx,
      actor,
      state,
      templateDocumentId,
    );
    if (
      !TEMPLATE_KINDS.includes(d.kind) ||
      d.visibility !== "shared" ||
      (d.parentDocumentId ?? null) !== null ||
      (await areaSlotsOf(tx, c, state, d.folderId))[0] !== TEMPLATES_SLOT
    )
      throw ownedChartRefused("template-kind");
    if (kind !== undefined && d.kind !== kind)
      throw ownedChartRefused("template-other-kind");
    if (!d.publicationId) throw ownedChartRefused("template-unpublished");
    const publishedAt = async (document) => {
      const read = document.publicationId
        ? await ownReads.readablePublication(
            tx,
            actor,
            state,
            document.id,
            document.publicationId,
          )
        : null;
      const revision = read?.facts.revisions?.[read.p.revisionId];
      return revision ? { p: read.p, revision } : null;
    };
    const published = await publishedAt(d);
    if (!published) throw new StoreError("not-found");
    if (await tx.documents.hasChartTable(d.id))
      throw ownedChartRefused("template-table");
    const reading = await publishedReading(tx, { d, ...published });
    return {
      d,
      revision: published.revision,
      ...reading,
      chartIds: await tx.documents.ownedChartIds(d.id),
      tableIds: await tx.documents.ownedTableIds(d.id),
      chart: async (id) => {
        const document = await tx.documents.get(id),
          own = await publishedAt(document);
        if (!own) throw ownedChartRefused("template-chart");
        return { d: document, revision: own.revision };
      },
    };
  }
  /**
   * DG-557: the charts `ids` of a template, read one by one. No chart the new document gets reads
   * a table, those of the template's own text included.
   */
  async function templateCharts(template, ids) {
    for (const chart of template.converted) requireNoTable(chart.yaml);
    const charts = [];
    for (const id of [...ids].sort()) {
      const chart = await template.chart(id);
      requireNoTable(chart.revision.yaml);
      charts.push(chart);
    }
    return charts;
  }
  /**
   * DG-557: prepares a document of a template's current publication. The text is checked with the
   * template's own charts and stored with their copies, which `executeCommand` writes with it.
   */
  async function prepareFromTemplate(
    { actor, templateDocumentId, kind, input, requestId },
    options,
  ) {
    commandAudit(actor, "document.create", requestId);
    const engine = await config.loadEngine();
    const read = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        template = await readTemplate(
          tx,
          actor,
          state,
          templateDocumentId,
          kind,
        );
      if (
        input.publicationId !== undefined &&
        input.publicationId !== template.d.publicationId
      )
        throw new StoreError("precondition-failed");
      if (input.design !== undefined && template.d.kind === "whiteboard")
        throw new StoreError("invalid-input");
      if (template.chartIds.length > MAX_OWNED_CHARTS)
        throw ownedChartRefused("template-full");
      const copyIds = Object.fromEntries(
        [
          ...template.chartIds,
          ...template.converted.map((chart) => chart.id),
        ].map((id) => [id, randomUUID()]),
      );
      const { placed } = placedCopies(engine, {
        kind: template.d.kind,
        text: template.text,
        ids: copyIds,
      });
      const charts = await templateCharts(
        template,
        placed.filter((id) => template.chartIds.includes(id)),
      );
      requireNoOwnTable(template.tableIds, { ...template, charts });
      return { ...template, copyIds, charts };
    });
    const { d, revision } = read,
      filled = filledTemplate(engine, {
        kind: d.kind,
        text: read.text,
        title: input.title,
        design: input.design,
      });
    const template = {
      id: d.id,
      publicationId: d.publicationId,
      named: input.publicationId !== undefined,
      folderId: d.folderId,
      revisionId: revision.id,
      text: read.text,
      converted: read.converted,
      charts: read.charts,
      chartIds: read.chartIds,
      copyIds: read.copyIds,
      assetIds: d.kind === "whiteboard" ? revision.assetIds : [],
      filled,
    };
    try {
      return await prepareCreate(
        {
          actor,
          input: {
            folderId: input.folderId,
            title: input.title,
            kind: d.kind,
            yaml: filled,
            schemaVersion: assetKind(d.kind).schemaVersion,
            dependencySelections: [],
          },
          requestId,
        },
        {
          ...options,
          story: d.kind === "story",
          headingIds: true,
          documentId: randomUUID(),
          template,
        },
      );
    } catch (error) {
      // For a trusted caller that shows where in the text a problem is; no route answers it.
      if (error?.code === "invalid-content")
        Object.defineProperty(error, "templateText", { value: filled });
      throw error;
    }
  }
  /**
   * DG-557: decided again under the locks: the same publication of the same template, with the
   * same charts, read as before: a conversion in between changes the reading of a publication
   * that stays the same. Anything else is `precondition-failed`; a caller that named no publication is
   * prepared again from the current one (`settled`).
   */
  async function templateUnmoved(tx, actor, state, template) {
    const now = await readTemplate(tx, actor, state, template.id);
    const moved = () => {
      const error = new StoreError("precondition-failed");
      if (!template.named) templateMoves.add(error);
      return error;
    };
    if (
      now.d.publicationId !== template.publicationId ||
      now.d.folderId !== template.folderId ||
      now.revision.id !== template.revisionId ||
      now.text !== template.text ||
      JSON.stringify(now.converted) !== JSON.stringify(template.converted) ||
      now.chartIds.join() !== template.chartIds.join()
    )
      throw moved();
    for (const chart of template.charts)
      if ((await now.chart(chart.d.id)).revision.id !== chart.revision.id)
        throw moved();
    // The same texts by now, but the template can have another table.
    requireNoOwnTable(now.tableIds, template);
  }
  /**
   * DG-557: writes the copies of a template's charts into the new document `parent`, whose row is
   * already there, then the charts its text held in the old form, and answers the new document's
   * pins, naming them.
   */
  async function writeTemplateCharts(tx, actor, p, parent, dependencies) {
    const copies = new Map();
    for (const { d, revision: r } of p.template.charts) {
      const made = await tx.documents.createWithRevision({
        id: p.template.copyIds[d.id],
        folderId: parent.folderId,
        ownerId: parent.ownerId,
        title: d.title,
        kind: OWNED_KIND,
        visibility: parent.visibility,
        parentDocumentId: parent.id,
        catalogSource: null,
        revision: {
          sourceBytes: r.sourceBytes,
          actorId: actor.id,
          schemaVersion: r.schemaVersion,
          rendererVersion: r.rendererVersion,
          summary: "",
          kind: p.revisionKind ?? "edit",
          valid: r.valid,
          diagnostics: r.diagnostics,
          reviewBasePublicationId: null,
          dependencies: r.dependencies,
          overrideBases: [],
          manifest: r.manifest?.version === 2 ? r.manifest : undefined,
          assetIds: r.assetIds,
        },
        audit: commandAudit(actor, "document.create", p.requestId),
      });
      copies.set(d.id, {
        documentId: made.id,
        revisionId: made.headRevisionId,
        contentHash: r.contentHash,
      });
    }
    const added = [];
    for (const { id, yaml } of p.template.converted) {
      const { revision, ...asset } = convertedChart(yaml),
        made = await tx.documents.createWithRevision({
          ...asset,
          id: p.template.copyIds[id],
          folderId: parent.folderId,
          ownerId: parent.ownerId,
          visibility: parent.visibility,
          parentDocumentId: parent.id,
          revision: {
            ...revision,
            actorId: actor.id,
            kind: p.revisionKind ?? "edit",
          },
          audit: commandAudit(actor, "document.create", p.requestId),
        });
      added.push({
        documentId: made.id,
        revisionId: made.headRevisionId,
        contentHash: (await tx.revisions.get(made.headRevisionId)).contentHash,
      });
    }
    return copiedPins(dependencies, copies, p.template.chartIds, added);
  }
  /**
   * DG-145: prepares the creation of an Image asset (kind `image`) in
   * `folderId`, titled `title`, whose first revision's source is the
   * descriptor text `descriptor` (image-descriptor.mjs) and links the one
   * existing image object `assetId` (asset_objects; validated, of an image
   * media type). It runs a normal create's rules: `document.create` on the
   * folder, the folder's kind refusals (kindsPlaceable: a Catalog folder
   * refuses an Image asset, DG-298), the read and write budgets, and
   * the `document.create` audit. The descriptor must be valid and name that
   * object's content hash; anything else is refused (`invalid-content`).
   *
   * It does NOT decide whether the actor may use the image object `assetId`:
   * the caller (the promote service, DG-145 step 2) must establish that the
   * actor may read and reuse that object before it calls this. No route
   * reaches it.
   */
  async function prepareCreateImage({
    actor,
    folderId,
    title,
    descriptor,
    assetId,
    requestId,
  }) {
    requireUuid(folderId);
    requireUuid(assetId);
    // The contract's document title, checked by the contract's own schema:
    // RenameDocument is exactly `{ title }` with CreateDocument's title rules
    // (1-512 code points, no NUL, no lone surrogate; astral text is allowed).
    validateRequest("RenameDocument", { title });
    if (typeof descriptor !== "string") throw new StoreError("invalid-input");
    requireSourceSize({ kind: "image", yaml: descriptor });
    exactSource(descriptor);
    commandAudit(actor, "document.create", requestId);
    const input = {
      folderId,
      title,
      kind: "image",
      yaml: descriptor,
      schemaVersion: assetKind("image").schemaVersion,
      dependencySelections: [],
    };
    const captured = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await authorized(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: folderId },
        { contentValidated: true },
      );
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: [],
        completion: { kind: "image", yamlText: descriptor },
        overlay: () => sources.ownArea(tx, actor, state, folderId),
        candidate: null,
      });
      captured.referenceDiagnostics.push(
        ...(await imageLink(tx, descriptor, [assetId])),
      );
      return withBudgets(tx, actor, state, captured, null, "image", descriptor);
    });
    const source = await sources.inspect(captured, {
        kind: "image",
        yamlText: descriptor,
        schemaVersion: input.schemaVersion,
      }),
      data = sources.get(source);
    if (!data.valid) throw invalidContent("image", data);
    const handle = Object.freeze({});
    prepared.set(handle, {
      type: "create",
      actorId: actor.id,
      sessionId: actor.sessionId,
      input,
      assetIds: [assetId],
      requestId,
      source,
      policyMutation: false,
    });
    return handle;
  }
  /**
   * DG-222-C: whether `actor` may create a document in `folderId` now (`document.create`, read
   * only, as `assets.authorizeUpload` decides before an upload's body is read). The create
   * decides again under its own lock; this only lets the route refuse before it reads a body.
   */
  async function authorizeCreate({ actor, folderId }) {
    requireUuid(folderId);
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await authorized(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: folderId },
        { contentValidated: true },
      );
    });
  }
  /**
   * DG-222-C: prepares the creation of a brand template (kind `story-template`) in
   * `folderId`, titled `title`, whose first revision is the manifest text `manifest` (the
   * template importer's draft, or a starter manifest). It runs a normal create's rules:
   * `document.create` on the folder, the folder's kind refusals (a Components or Catalog folder
   * refuses the kind), the read and write budgets and the `document.create` audit. The new
   * document is a shared draft: nothing is published here. Two callers reach it: the template
   * import route (template-import-services.mjs) and the starter seed (starter-seed.mjs), which
   * publishes the starter template afterwards.
   */
  async function prepareCreateTemplate({
    actor,
    folderId,
    title,
    manifest,
    requestId,
    kind = "story-template",
    newDesign,
    revisionKind,
    folderSystem = false,
    artwork = [],
  }) {
    requireUuid(folderId);
    validateRequest("RenameDocument", { title });
    // DG-335 E3: the hosted MCP's template import stores its first revision as kind mcp.
    const firstKind = callerKind(revisionKind);
    if (typeof manifest !== "string" || !DESIGN_CREATE_KINDS.includes(kind))
      throw new StoreError("invalid-input");
    requireSourceSize({ kind, yaml: manifest });
    exactSource(manifest);
    commandAudit(actor, "document.create", requestId);
    const input = {
      folderId,
      title,
      kind,
      yaml: manifest,
      schemaVersion: assetKind(kind).schemaVersion,
      dependencySelections: [],
    };
    const captured = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await authorized(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: folderId },
        { contentValidated: true },
      );
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: [],
        completion: { kind, yamlText: manifest },
        overlay: () => sources.ownArea(tx, actor, state, folderId),
        candidate: null,
      });
      return withBudgets(tx, actor, state, captured, null, kind, manifest, {
        available: artwork,
      });
    });
    const source = await sources.inspect(captured, {
        kind,
        yamlText: manifest,
        schemaVersion: input.schemaVersion,
      }),
      data = sources.get(source);
    if (!data.valid) throw invalidContent(kind, data);
    const handle = Object.freeze({});
    prepared.set(handle, {
      type: "create",
      actorId: actor.id,
      sessionId: actor.sessionId,
      input,
      requestId,
      source,
      policyMutation: false,
      ...(firstKind ? { revisionKind: firstKind } : {}),
      // DG-327, DG-548: a new design's draft decides its section and its name again when it is
      // written.
      // DG-611: a design of a system in a folder decides its name only, not a Design section.
      ...(newDesign
        ? { newDesign: { kind, name: newDesign, folderSystem } }
        : {}),
      // DG-547: the backfill's new theme package, its name checked again under the package lock.
      ...(kind === "design-package" && !newDesign
        ? { newPackage: { name: parsePackage(manifest).manifest?.package } }
        : {}),
    });
    return handle;
  }
  /**
   * DG-260: prepares the project file of a new project (createProject,
   * project-services.mjs): kind `project`, titled `title`, whose first
   * revision is `text`. It is checked as a create in `parentFolderId` (the
   * folder its project folder will be made in: `document.create` there, the
   * capture and the budgets); `placeProjectFile` then places it into the new
   * project folder inside the folder's own transaction. The text must be a
   * valid project file. Internal: no route reaches it.
   */
  async function prepareProjectFile({
    actor,
    parentFolderId,
    title,
    text,
    requestId,
    revisionKind,
    kind = "project",
  }) {
    requireUuid(parentFolderId);
    validateRequest("RenameDocument", { title });
    const firstKind = callerKind(revisionKind);
    if (typeof text !== "string") throw new StoreError("invalid-input");
    // DG-256: a product file is placed the same way (createProduct).
    if (!["project", "product"].includes(kind))
      throw new StoreError("invalid-input");
    requireSourceSize({ kind, yaml: text });
    exactSource(text);
    commandAudit(actor, "document.create", requestId);
    const input = {
      folderId: parentFolderId,
      title,
      kind,
      yaml: text,
      schemaVersion: assetKind(kind).schemaVersion,
      dependencySelections: [],
    };
    const captured = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await authorized(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: parentFolderId },
        { contentValidated: true },
      );
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: [],
        completion: { kind, yamlText: text },
        overlay: () => sources.ownArea(tx, actor, state, parentFolderId),
        candidate: null,
      });
      return withBudgets(tx, actor, state, captured, null, kind, text);
    });
    const source = await sources.inspect(captured, {
        kind,
        yamlText: text,
        schemaVersion: input.schemaVersion,
      }),
      data = sources.get(source);
    if (!data.valid) throw invalidContent(kind, data);
    const handle = Object.freeze({});
    prepared.set(handle, {
      type: "create",
      project: "prepared",
      actorId: actor.id,
      sessionId: actor.sessionId,
      input,
      requestId,
      source,
      revisionKind: firstKind,
      policyMutation: true,
    });
    return handle;
  }
  /**
   * DG-260: places a prepared project file (prepareProjectFile) into the
   * new project folder `folderId`, in the caller's transaction `tx` (the
   * folder create's). Runs the create's rules there, the profile placement
   * rules included. Once only per handle. Returns `{ value, etag }` as
   * create does.
   */
  async function placeProjectFile(tx, { actor, handle, folderId }) {
    requireUuid(folderId);
    const p = prepared.get(handle);
    if (!p || p.project !== "prepared") throw new StoreError("invalid-input");
    p.project = "placed";
    p.input.folderId = folderId;
    return execute(tx, { actor, prepared: handle });
  }
  /**
   * Prepares a save of `documentId` (executed by `execute`). Its reads (the head, If-Match, the
   * capture of every reference, the checks) run in a read transaction of their own; with
   * `options.tx` (DG-445), a write transaction the trusted caller holds open, they run there
   * instead, so they see what that transaction already wrote: addProjectRelease links the
   * releases document it created in that transaction, and a refused link rolls the create back.
   * `prepareSave` only reads, in either case. No route or MCP tool passes `tx`.
   */
  async function prepareSave(
    { actor, documentId, input: request, ifMatch, requestId },
    options = {},
  ) {
    requireUuid(documentId);
    requireSourceSize(request);
    const input = structuredClone(validateRequest("SaveRevision", request));
    exactSource(input.yaml);
    preconditions.validateIfMatch(ifMatch);
    commandAudit(actor, options.action ?? "document.write", requestId);
    const catalogKnows = await catalogCheck(actor, input.yaml);
    // DG-317: a save through the public command stores every heading with its id, the head's
    // ids given back first; the kind and the head are known once the read below has them.
    const sent = input.yaml;
    let insertions = [];
    const reads = options.tx
      ? (step) => step(options.tx)
      : (step) => c.store.read(step);
    const initial = await reads(async (tx) => {
      const state = await c.authenticate(tx, actor),
        h = await head(tx, actor, state, documentId);
      ({ text: input.yaml, insertions } =
        options.headingIds === true
          ? storedHeadingIds(h.d.kind, sent, h.r.yaml)
          : { text: sent, insertions: [] });
      // DG-145: the request names no kind, so the check above held it to the
      // largest kind's limit; now the document's kind is known, its own limit
      // applies (an Image asset's 8,000 bytes), a restore's text included.
      requireSourceSize({ kind: h.d.kind, yaml: input.yaml });
      // A stale If-Match is 412; a current If-Match with an expectedRevisionId
      // that is not the head is a domain conflict (409, contract).
      preconditions.requireIfMatch({
        ifMatch,
        tenantId: c.settings.tenantId,
        kind: "document",
        id: documentId,
        lockedVersion: h.d.version,
      });
      if (h.d.headRevisionId !== input.expectedRevisionId)
        throw new StoreError("conflict");
      // DG-609 (lead decision 2026-12-20): an import's "check this" marks are dropped only by a
      // person confirming them (`confirmDesignChecks`); a save, a restore included, may neither
      // add nor drop one. Any other change to a package with marks is an ordinary save.
      if (
        h.d.kind === "design-package" &&
        options.checksConfirm !== true &&
        !sameChecks(packageChecks(h.r.yaml), packageChecks(input.yaml))
      )
        throw Object.assign(new StoreError("invalid-input"), {
          rule: IMPORT_CHECKS_RULE,
        });
      // The head's base carries over while the review target stays; the
      // first save after a folder proposal's approval (DG-128) starts from
      // the publication that approval made.
      // Owner decision 2026-11-04: an original in the Public area is
      // published after every save (`publishPublic`), so its review base is
      // always its current publication. The server sets it, whatever base
      // the caller read before the last automatic publication.
      const publicOriginal =
        typeof config.publishPublic === "function" &&
        h.d.visibility === "shared" &&
        h.d.kind !== "catalog-entry" &&
        !h.d.lineage &&
        !h.d.publishedAs &&
        (await catalogPlace(tx, c, state, h.d.folderId)) === "public";
      // DG-611: a published design system in a Personal or team folder, and each design of it,
      // is edited where it lies and published in place (review-services.mjs
      // `publishFolderSystem`), whatever saved it (the designs pages, MCP, a table of contents
      // edit). Its review base is always its current publication, as the editor's own saves
      // send it (managed-editing.ts `reviewBase`), so the next version is not stale from the start.
      const folderSystemOriginal =
        !publicOriginal &&
        h.d.publicationId !== null &&
        h.d.visibility === "shared" &&
        ["design-package", ...PACKAGE_MEMBER_KINDS].includes(h.d.kind) &&
        !h.d.lineage &&
        !h.d.publishedAs &&
        Boolean(h.d.folderId) &&
        inFolderSystemPlace(await areaSlotsOf(tx, c, state, h.d.folderId));
      const explicitBase =
        publicOriginal ||
        folderSystemOriginal ||
        Object.hasOwn(input, "reviewBasePublicationId");
      const base =
        publicOriginal || folderSystemOriginal
          ? h.d.publicationId
          : Object.hasOwn(input, "reviewBasePublicationId")
            ? input.reviewBasePublicationId
            : h.r.reviewTargetId ===
                (h.d.lineage?.sourceDocumentId ?? h.d.publishedAs ?? h.d.id)
              ? h.r.reviewBasePublicationId
              : await tx.documents.publishedAsBase(h.d);
      const {
        documentIds: baseDocumentIds,
        assetIds: baseAssetIds,
        text: baseText,
      } = await checkBase(tx, actor, state, h.d, base, explicitBase);
      let inherited = { f: h.f, r: h.r };
      if (options.restoreId) {
        const f = await authorized(tx, actor, state, "history.restore", {
          kind: "document",
          id: documentId,
          revisionId: options.restoreId,
        });
        inherited = { f, r: f.revisions[options.restoreId] };
        // DG-587: an older version of a table in a workbook comes back with the shared
        // choices as they are now; one that names a list which is gone keeps its own.
        const parentId = h.d.parentDocumentId ?? null;
        if (h.d.kind === "table") {
          const parent =
            parentId === null ? null : await head(tx, actor, state, parentId);
          input.yaml = withLists(
            input.yaml,
            parent?.d.kind === "workbook" ? listsOf(parent.r.yaml) : {},
          );
        }
      }
      // DG-610: no text goes back on brand with custom colours left in it, a private draft's
      // neither, and a shared one says on or off. Asked once the saver may write here, over the
      // head they named, and may restore; the colours told are those of the text they sent.
      requireColoursGone(h.d.kind, h.r.yaml, input.yaml);
      if (h.d.visibility !== "private") requireBrandLine(h.d.kind, input.yaml);
      // DG-137: a document's pins follow its references on every save, a restore included:
      // they are derived again from the restored text. A reference its saver cannot read keeps
      // the head's pin, else the restored revision's.
      const follows = assetKind(h.d.kind)?.references === "follow";
      // DG-145: an Image asset pins nothing and keeps the one image object
      // its revision inherits; a client naming pins or linked assets is 400.
      const fixed = assetKind(h.d.kind)?.references === "none";
      if (
        fixed &&
        [
          input.dependencySelections,
          input.addedDependencySelections,
          input.assetIds,
        ].some((list) => Array.isArray(list) && list.length > 0)
      )
        throw new StoreError("invalid-input");
      // DG-138: a kept pin carries its reference's rows from the revision whose pin it keeps
      // (the head's, else the restored revision's); on a restore every row of the restored
      // revision also counts for the key and body hash match, so a restored body keeps the
      // basis it was written against.
      const rowsOf = async (revisionId) =>
        follows && tx.overrideBases ? tx.overrideBases.list(revisionId) : [];
      const headRows = await rowsOf(h.r.id);
      const restoredOverrides =
        inherited.r.id === h.r.id ? [] : await rowsOf(inherited.r.id);
      const parentOverrides = [
        ...headRows,
        ...restoredOverrides.filter(
          (row) =>
            !h.r.dependencies.some((head) => head.reference === row.reference),
        ),
      ];
      // DG-165: what the block revisions this save pins name: their pictures
      // are linked as the text's are, and the diagram each diagram view block
      // draws is pinned as a ::diagram target is (the commit reads both again
      // under lock).
      const blockFacts =
        follows &&
        assetKind(h.d.kind)?.format === "markdown" &&
        h.d.kind === "doc"
          ? await pinnedBlockFacts(tx, {
              documentId: h.d.id,
              text: input.yaml,
              parentRevisionId: h.r.id,
              restoredFromRevisionId: options.restoreId ?? null,
            })
          : { imageIds: [], viewTargets: [] };
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: options.restoreId ? undefined : input.dependencySelections,
        additions: options.restoreId
          ? undefined
          : input.addedDependencySelections,
        completion:
          options.restoreId && !follows
            ? undefined
            : { kind: h.d.kind, yamlText: input.yaml },
        overlay: () => sources.ownArea(tx, actor, state, h.d.folderId),
        inherited,
        catalogKnows,
        ...(follows
          ? {
              references: {
                documentId: h.d.id,
                // DG-260: a project file's `below` roles are checked against its folder.
                folderId: h.d.folderId,
                excludePrivate: h.d.visibility !== "private",
                parentPins: [
                  ...h.r.dependencies,
                  ...inherited.r.dependencies.filter(
                    (pin) =>
                      !h.r.dependencies.some(
                        (head) => head.reference === pin.reference,
                      ),
                  ),
                ],
                parentOverrides,
                restoredOverrides,
                blockTargets: blockFacts.viewTargets,
              },
            }
          : {}),
        candidate: assetKind(h.d.kind)?.catalog
          ? {
              documentId: h.d.id,
              targetDocumentId:
                h.d.lineage?.sourceDocumentId ?? h.d.publishedAs ?? h.d.id,
              descriptor: h.d.catalogSource,
            }
          : null,
      });
      await withBudgets(
        tx,
        actor,
        state,
        captured,
        h.d.id,
        h.d.kind,
        input.yaml,
      );
      // DG-557: a text with the placeholder charts of an earlier version's read is no text to
      // save, a private draft's neither; a restore's text is a stored one.
      const placeholders = options.restoreId
        ? null
        : await refusedPlaceholders(tx, {
            documentId,
            kind: h.d.kind,
            text: input.yaml,
            diagnostics: captured.referenceDiagnostics,
          });
      if (placeholders)
        captured.referenceDiagnostics = placeholders.diagnostics;
      // DG-136, DG-137: a document's client sends no assetIds (400).
      if (follows && Array.isArray(input.assetIds) && input.assetIds.length > 0)
        throw new StoreError("invalid-input");
      // DG-139 step 5: a document's images are derived from its text on
      // every save, a restore included (asset-services.mjs). DG-260: a
      // project file links no image object (its pictures are pinned Image
      // assets), so it keeps none. DG-536: a whiteboard's are derived from its
      // image objects.
      const { format, ownedMedia } = assetKind(h.d.kind) ?? {};
      const markdown = assetKind(h.d.kind)?.format === "markdown";
      // DG-165: the pictures the block revisions this save pins name (above).
      const blockImageIds = markdown ? blockFacts.imageIds : [];
      const derived = ownedMedia
        ? await images.derive(tx, actor, state, {
            documentId: h.d.id,
            format,
            text: input.yaml,
            sourceBytes: Buffer.byteLength(input.yaml),
            current: h.r,
            inherited: inherited.r,
            baseAssetIds,
            // A copy's closure includes its source revision (policy traverse).
            lineage: h.d.lineage
              ? (h.f.revisions?.[h.d.lineage.sourceRevisionId] ?? null)
              : null,
            linkedEarlier: (list) =>
              assets(tx, actor, state, list, h.r, inherited),
            blockImageIds,
          })
        : null;
      if (derived) captured.referenceDiagnostics.push(...derived.diagnostics);
      // DG-610: a private draft keeps a wrong brand line as an error. The dialect reports a
      // diagram's itself.
      const brandLine =
        h.d.kind === "diagram" ? null : brandReading(h.d.kind, input.yaml);
      if (brandLine?.state === "invalid")
        captured.referenceDiagnostics.push({
          ...referenceDiagnostic("not-in-enum", "error", brandLine.message),
          stage: "dialect",
        });
      const ids = derived
        ? derived.assetIds
        : !fixed && Object.hasOwn(input, "assetIds")
          ? input.assetIds
          : inherited.r.assetIds;
      const assetDocumentIds = derived
        ? derived.documentIds
        : await assets(tx, actor, state, ids, h.r, inherited);
      // DG-145: a descriptor naming another object than the linked one makes
      // the revision invalid (a shared document then refuses it, below). Only an
      // Image asset links an object: a story-template also pins nothing
      // (DG-221) but carries no descriptor (DG-222-D), and a story follows its
      // references (DG-288).
      if (assetKind(h.d.kind)?.format === "image-descriptor")
        captured.referenceDiagnostics.push(
          ...(await imageLink(tx, input.yaml, ids)),
        );
      // DG-260: a project file's read-only keys, its owner rule and the
      // title and folder name its `name` sets (profile-save.mjs).
      const profile = await planProfileSave(tx, {
        actor,
        state,
        tenantId: c.settings.tenantId,
        document: h.d,
        facts: h.f,
        headText: h.r.yaml,
        text: input.yaml,
        // DG-262: the project services' own flows write `contributors`.
        flow: options.profileFlow === true,
      });
      if (profile) captured.referenceDiagnostics.push(...profile.diagnostics);
      // DG-258 (RS-22 §3): a product binds an entry of the Public catalog
      // that no other Public product binds.
      if (h.d.kind === "product") {
        await freeCatalogBinding(tx, c, actor, state, {
          kind: h.d.kind,
          text: input.yaml,
          except: [h.d.id, h.d.publishedAs, h.d.lineage?.sourceDocumentId],
        });
        const missing = await catalogBindingDiagnostic(tx, {
          tenantId: c.settings.tenantId,
          text: input.yaml,
          shippedIcon,
          diagnostic: referenceDiagnostic,
        });
        if (missing) captured.referenceDiagnostics.push(missing);
        // DG-311: a `defaults.icon` naming a catalog entry names one that
        // exists, as `catalog` must.
        const missingIcon = await catalogIconDiagnostic(tx, {
          tenantId: c.settings.tenantId,
          text: input.yaml,
          shippedIcon,
          diagnostic: referenceDiagnostic,
        });
        if (missingIcon) captured.referenceDiagnostics.push(missingIcon);
      }
      // DG-533: a whiteboard save's retired IDs, from the head's stored ever-seen set (one
      // row, never the history); a restore brings its revision back as it was. DG-534: less
      // the ones the save proves it brings back for the same thing.
      const retiredIds =
        assetKind(h.d.kind)?.format === "whiteboard" && !options.restoreId
          ? retiredWhiteboardIds(
              await tx.revisions.whiteboardIds(h.d.headRevisionId),
              h.r.yaml,
            )
          : [];
      const returnedIds = await returnedWhiteboardIds(
        tx,
        actor,
        state,
        h,
        input,
        retiredIds,
        options.returnedByBase === true ? (baseText ?? null) : null,
      );
      // DG-585: a table save renaming choice options (`renameOptions`) carries them into the
      // rows in its own transaction (execute). Refused before anything is written on any
      // other kind, on a restore, without the row store's hook (unit wiring), and when a
      // rename does not fit the head or the saved text (renamesFit, the define engine's rules).
      // DG-587: a workbook's renames name its shared lists, and reach every table that uses them.
      if (input.renameOptions !== undefined) {
        const fits = { table: renamesFit, workbook: listRenamesFit }[h.d.kind];
        if (
          !fits ||
          options.restoreId ||
          typeof config.renameTableOptions !== "function" ||
          fits(h.r.yaml, input.yaml, input.renameOptions) !== null
        )
          throw new StoreError("invalid-input");
      }
      // DG-587: a workbook owns its tables or, as a template, holds copies of them; never both.
      if (
        h.d.kind === "workbook" &&
        h.r.yaml !== input.yaml &&
        !templateParts(h.r.yaml) &&
        templateParts(input.yaml)
      )
        throw templateMixed();
      // DG-587: a table of a workbook does not change the choices it shares: the workbook's
      // save does, for every table that uses them.
      if (
        h.d.kind === "table" &&
        h.d.parentDocumentId &&
        !options.restoreId &&
        h.r.yaml !== input.yaml
      ) {
        const parent = await head(tx, actor, state, h.d.parentDocumentId);
        const left =
          parent.d.kind === "workbook"
            ? listsLeft(h.r.yaml, input.yaml, listsOf(parent.r.yaml))
            : [];
        if (left.length)
          throw tableProblems(
            left.map(({ index, label }) => ({
              code: "shared-choices",
              path: `columns[${index}]`,
              message: `The choices of ${label} are shared by the tables of this workbook. Change them in the workbook, not in one table.`,
            })),
          );
      }
      return {
        profile,
        h: { d: h.d, r: h.r },
        captured,
        base,
        explicitBase,
        assetIds: [...ids],
        images: derived?.images ?? null,
        imagesRefused:
          format === "whiteboard" && derived.diagnostics.length > 0,
        blockImageIds,
        blockViewTargets: blockFacts.viewTargets,
        placeholderProblems: placeholders?.problems ?? [],
        restore: options.restoreId ? inherited.r : null,
        // DG-557: what the conversion of the restored text will hold, locked with the document.
        conversionRows: options.restoreId
          ? await chartConversion.restoredRows(tx, {
              documentId,
              kind: h.d.kind,
              text: input.yaml,
            })
          : [],
        baseDocumentIds,
        assetDocumentIds,
        retiredIds: retiredIds.filter((id) => !returnedIds.includes(id)),
        returnedIds,
        // DG-587: the tables whose shared choices this save may change, locked with it.
        listTableIds:
          h.d.kind === "workbook" && h.r.yaml !== input.yaml
            ? (await tx.documents.ownedTables(documentId)).map(({ id }) => id)
            : [],
        // DG-590: the table a form names, locked with the sources.
        ...(await formSaveAllowed(tx, actor, state, h, input.yaml)),
        // DG-584: a restore too: the rows name the head's keys, so a restored revision whose
        // column carries a head column's label under another key is the same key change.
        ...(assetKind(h.d.kind)?.format === "table"
          ? { previousText: h.r.yaml }
          : {}),
      };
    });
    const source = await sources.inspect(initial.captured, {
        kind: initial.h.d.kind,
        yamlText: input.yaml,
        schemaVersion: input.schemaVersion,
        retiredIds: initial.retiredIds,
        // DG-584: a table save or restore keeps the column keys of the head it replaces.
        ...(initial.previousText !== undefined
          ? { previousText: initial.previousText }
          : {}),
      }),
      inspection = sources.get(source);
    // DG-533: a whiteboard past a capacity limit, or reusing a retired ID, is refused whatever
    // its visibility (a private draft keeps other errors, never a board past the limits every
    // reader is sized for nor one breaking the never-reused ID rule, invariant 2).
    // DG-554: a chart is refused whenever it is invalid, a private one included: no reader
    // draws a source `validateChart` refuses, so an invalid chart is never stored.
    // DG-584: so is a table: the row store and its readers rely on a valid definition.
    // DG-587: so is a workbook: its tables read their shared choices from it.
    // DG-590: so is a form, which must not wait as a draft that hides who answers.
    // DG-536: so is a whiteboard naming a picture it does not own, with one sentence whether
    // or not that picture exists elsewhere.
    // DG-557: so is a text placing a chart that only an earlier version's read shows.
    if (
      (initial.h.d.visibility === "shared" ||
        initial.imagesRefused ||
        initial.placeholderProblems.length > 0 ||
        ["chart", "table", "workbook", "form"].includes(
          assetKind(initial.h.d.kind)?.format,
        ) ||
        inspection.inspection?.issues?.some((issue) =>
          ["capacity-exceeded", "reused-id"].includes(issue.code),
        )) &&
      !inspection.valid
    ) {
      const error = invalidContent(initial.h.d.kind, inspection);
      // DG-557: the reason in the refusal's message too, each line first.
      if (initial.placeholderProblems.length)
        error.storyProblems = [
          ...initial.placeholderProblems,
          ...(error.storyProblems ?? []),
        ];
      throw refusedInSent(error, insertions);
    }
    if (
      input.schemaVersion !==
      (initial.restore?.schemaVersion ?? input.schemaVersion)
    )
      throw new StoreError("invalid-input");
    const handle = Object.freeze({});
    prepared.set(handle, {
      type: "save",
      actorId: actor.id,
      sessionId: actor.sessionId,
      input: structuredClone(input),
      requestId,
      source,
      documentId,
      ifMatch,
      initial,
      action: options.action ?? "document.write",
      auditDetails: options.auditDetails ?? null,
      component: options.component ?? null,
      revisionKind: saveKind(input, options),
      insertions,
      // DG-260: a new project owner gains a folder-owner grant.
      policyMutation: Boolean(initial.profile?.ownerSubjectId),
    });
    return handle;
  }
  /**
   * DG-534: the retired IDs a whiteboard save brings back for the same thing. An ID never comes
   * to mean another thing, but a deleted thing may return (an undo, "Keep mine") when the save
   * names an earlier revision of this board (`returnedFromRevisionIds`) that declares the ID for
   * it: the same object type, or likewise a layout cell, an area or a step.
   *
   * Naming one takes what reading it takes (`history.read` and authoring, as getRevision). A
   * revision of another document and an unknown one are the same `invalid-input`, as is the
   * argument on any other kind. The named texts are read only when the save uses a retired ID,
   * and no further than the last one is proved. Revisions are immutable and the save's head is
   * checked again under its lock, so what is proved here still holds when the store writes.
   *
   * DG-567: `baseText`, the text of the publication the save names as its review base, when a
   * trusted caller asks for it (`prepareSave` option `returnedByBase`; no route or MCP tool
   * does): the combine of a stale whiteboard proposal keeps every thing the current Public board
   * holds under the ID that board gives it, so a thing that board declares the same is brought
   * back too, as one a named revision declares.
   */
  async function returnedWhiteboardIds(
    tx,
    actor,
    state,
    h,
    input,
    retiredIds,
    baseText = null,
  ) {
    const named = input.returnedFromRevisionIds;
    if (named === undefined && baseText === null) return [];
    if (assetKind(h.d.kind)?.format !== "whiteboard")
      throw new StoreError("invalid-input");
    requireAuthoring(h.f, actor, state.now, h.d.id);
    if (named?.length && !(await tx.revisions.allOf(h.d.id, named)))
      throw new StoreError("invalid-input");
    const open = returnedWhiteboardThings(input.yaml, retiredIds),
      returned = [...open.keys()];
    if (baseText !== null && open.size) proveReturnedThings(open, baseText);
    for (const revisionId of named ?? []) {
      if (open.size === 0) break;
      const f = await authorized(
        tx,
        actor,
        state,
        "history.read",
        { kind: "document", id: h.d.id, revisionId },
        { partial: true },
      );
      proveReturnedThings(open, f.revisions[revisionId].yaml);
    }
    return returned.filter((id) => !open.has(id));
  }
  /**
   * Checks the review base a save names. Answers the documents the commit locks and the pictures
   * that publication shows: this person reads them there now, so the save may link them. The
   * commit calls this again, so a publication no longer readable then refuses the save.
   */
  async function checkBase(tx, actor, state, d, base, explicit) {
    if (!explicit) return { documentIds: [], assetIds: [] };
    // A copy is reviewed against its source, a document published into a
    // Public folder (DG-128) against the document that approval created.
    const targetId = d.lineage?.sourceDocumentId ?? d.publishedAs ?? d.id;
    const target = await boundedMetadata(tx, c, state, (r) =>
      r.documents.getProjectionRecord({
        tenantId: c.settings.tenantId,
        id: targetId,
      }),
    );
    // A base for the wrong document (or a null base on a private copy) is
    // invalid input (400). A base that names the target but is no longer
    // its current publication is `stale-base` (409): a publication landed
    // since the caller chose it, for example between a reconcile plan and
    // its save, and the caller must reconcile again.
    if (base === null) {
      if (d.visibility === "private") throw new StoreError("invalid-input");
      if (target.publicationId !== null) throw new StoreError("stale-base");
      return { documentIds: [targetId], assetIds: [] };
    }
    const f = await authorized(tx, actor, state, "publication.read", {
        kind: "publication",
        id: base,
      }),
      p = f.publications[base];
    if (p.documentId !== targetId) throw new StoreError("invalid-input");
    if (target.publicationId !== base) throw new StoreError("stale-base");
    return {
      documentIds: Object.keys(f.documents),
      assetIds: f.revisions[p.revisionId].assetIds,
      text: f.revisions[p.revisionId].yaml,
    };
  }
  async function assets(tx, actor, state, ids, current, inherited) {
    if (
      !Array.isArray(ids) ||
      ids.length > 500 ||
      new Set(ids).size !== ids.length
    )
      throw new StoreError("invalid-input");
    const documentIds = new Set();
    for (const id of ids) {
      requireUuid(id);
      // B5 has not supplied a staged-upload binding: reuse only links already on
      // the authorized head or selected immutable copy/restore revision.
      let owner = current.assetIds.includes(id) ? current : inherited.r;
      if (!owner.assetIds.includes(id)) {
        const candidates = await boundedMetadata(tx, c, state, (reads) =>
          reads.assets.listDocumentRevisionLinks({
            tenantId: c.settings.tenantId,
            documentId: current.documentId,
            assetId: id,
            maxLinks: state.readBudget.folderMembers,
          }),
        );
        if (!candidates.length) throw new StoreError("not-found");
        // All candidates must currently be readable: no hidden-source fallback.
        for (const revisionId of candidates) {
          const f = await authorized(tx, actor, state, "history.read", {
            kind: "document",
            id: current.documentId,
            revisionId,
          });
          for (const id of Object.keys(f.documents)) documentIds.add(id);
          owner = f.revisions[revisionId];
        }
      }
      const f = await c.load(tx, actor, state, "document.read", {
        kind: "document",
        id: owner.documentId,
        revisionId: owner.id,
      });
      for (const id of Object.keys(f.documents)) documentIds.add(id);
      const a = f.assets[id];
      if (
        !a ||
        a.status !== "validated" ||
        !a.owners.some(
          (o) => o.documentId === owner.documentId && o.revisionId === owner.id,
        )
      )
        throw new StoreError("not-found");
      // The containing source authorization was already established with its exact scope.
    }
    return [...documentIds].sort();
  }
  const lock = (tx, ids, actor, state) =>
    lockSourceDocuments(c, tx, ids, actor, state);
  /**
   * DG-590: what a save of a form needs beyond the form itself: the right to read and change the
   * table it names (`provenFormTable`), and, once anybody has answered, no change of whether the
   * form hides who answered: the people who answered were told one of the two.
   */
  async function formSaveAllowed(tx, actor, state, h, text) {
    const proven = await provenFormTable(sources.load, tx, {
      actor,
      state,
      kind: h.d.kind,
      text,
    });
    if (proven.formTableId)
      await refuseNamesChange(tx, { document: h.d, before: h.r.yaml, text });
    return proven;
  }
  /**
   * The revision a save, a restore or a save's replay answers. DG-534: a whiteboard's with
   * `highestRetiredIds`, as getRevision answers it, so the browser's next new ID needs no read.
   */
  async function savedRevision(tx, d, r) {
    const value = revisionDto(r);
    if (assetKind(d.kind)?.format !== "whiteboard") return value;
    return {
      ...value,
      highestRetiredIds: highestRetiredIds(
        await tx.revisions.retiredWhiteboardIds(r.id, r.yaml),
      ),
    };
  }
  async function prove(tx, actor, state, d) {
    const f = await authorized(tx, actor, state, "document.write", {
      kind: "document",
      id: d.id,
      revisionId: d.headRevisionId,
    });
    if (
      assetKind(f.documents[d.id].kind)?.catalog &&
      f.documents[d.id].visibility === "shared"
    )
      c.decide(f, actor, state.now, "catalog.write", {
        kind: "document",
        id: d.id,
        revisionId: d.headRevisionId,
      });
    return { f, d: f.documents[d.id], r: f.revisions[d.headRevisionId] };
  }
  /**
   * DG-342 (owner decision 2026-11-12): whether a committed write's document
   * may lie in the Public area, from the facts the write transaction already
   * proved it with. False only when those facts show it outside Public; the
   * after-commit publish is then not scheduled.
   */
  const publicPlace = new WeakMap();
  /** DG-574: the results of saves of owned charts. */
  const ownedSaves = new WeakSet();
  /**
   * Owner decision 2026-11-04: what an owner writes in the Public area is
   * readable by every signed-in person. Every committed create or save asks
   * `config.publishPublic` (the review services' publishPublicHead, which
   * publishes only a head in the Public area that is not yet published) to
   * run after the commit, in its own transaction; a refusal there leaves the
   * write a draft and never fails it. A dry run never commits, so never asks.
   * The callback runs before the command returns, so a publication it made
   * moves the returned entity tag (and a created document's publication) to
   * the document as published: the editor's next save matches it.
   * DG-342 (owner decision 2026-11-12): a write whose facts place the
   * document outside Public does not ask; a save that races a folder move
   * into Public is published by the next save there.
   * DG-574: a chart that belongs to a document is published with that
   * document, inside this transaction (`config.publishSavedOwned`), never
   * after it: the save and the publication succeed or fail together.
   */
  async function execute(tx, args) {
    let out;
    try {
      out = await executeCommand(tx, args);
    } catch (error) {
      // DG-586: a table that would work itself out names the tables this person can open.
      throw typeof config.nameTableCircle === "function"
        ? await config.nameTableCircle(tx, args.actor, error)
        : error;
    }
    const p = prepared.get(args.prepared),
      documentId = p.type === "create" ? out.value?.id : p.documentId;
    // DG-585: a choice rename's rows, in this transaction, after the new head is written: the
    // definition and the rows commit together or not at all (prepareSave checked the renames).
    const savedKind = p.type === "save" ? p.initial.h.d.kind : p.input.kind;
    if (
      p.type === "save" &&
      savedKind === "table" &&
      p.input.renameOptions?.length
    )
      try {
        await config.renameTableOptions(tx, {
          actor: args.actor,
          documentId,
          yaml: p.input.yaml,
          renames: p.input.renameOptions,
        });
      } catch (error) {
        // Its `forbidden` (rows this saver may not move) is the save's 403 (routes/domain.mjs).
        throw asChoiceRenameRefusal(error);
      }
    // DG-587: a workbook's shared choices, in the tables that use them.
    if (
      p.type === "save" &&
      savedKind === "workbook" &&
      p.initial.h.r.yaml !== p.input.yaml
    )
      try {
        await workbooks.spreadLists(tx, {
          actor: args.actor,
          documentId,
          yaml: p.input.yaml,
          renames: p.input.renameOptions,
          lockedIds: p.initial.listTableIds,
          kind: p.revisionKind,
          requestId: p.requestId,
        });
      } catch (error) {
        throw asChoiceRenameRefusal(error);
      }
    // DG-586: the links of a new table version, and the cells of a column that became a link or
    // stopped being one, in this transaction too.
    if (
      assetKind(savedKind)?.format === "table" &&
      typeof config.applyTableDefinition === "function"
    )
      try {
        const applied = await config.applyTableDefinition(tx, {
          actor: args.actor,
          documentId,
          before: p.type === "save" ? p.initial.previousText : null,
          yaml: p.input.yaml,
          // Only the review services say so (a merge they approve), never a route.
          ...(args.approval === true
            ? { approval: true, publishes: true }
            : {}),
        });
        // DG-593: the page says that names of people are ordinary text from now on.
        if (p.type === "save" && applied?.namesWritten)
          out.value = { ...out.value, namesWritten: true };
      } catch (error) {
        throw asChoiceRenameRefusal(error);
      }
    if (ownedSaves.has(out)) {
      const published =
        typeof config.publishSavedOwned === "function" &&
        publicPlace.get(out) !== false
          ? await config.publishSavedOwned(tx, {
              actor: args.actor,
              documentId,
              requestId: p.requestId,
            })
          : null;
      if (published?.stayedDraft) {
        if (savedKind === OWNED_KIND) sayStayedDraft(out, published);
      } else if (published)
        out.etag = tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: documentId,
          version: String(published.version),
        });
      return out;
    }
    if (documentId && publicPlace.get(out) !== false)
      publishAfter(tx, out, {
        actor: args.actor,
        documentId,
        requestId: p.requestId,
        whole: p.type === "create",
        chart: savedKind === OWNED_KIND,
      });
    return out;
  }
  /**
   * DG-593: the answer to a chart's create, save, restore or move to the library says why the
   * chart stayed a draft. Told of the chart itself only: what merely shows such a chart says
   * nothing, as its saver may not be able to open that chart.
   */
  function sayStayedDraft(out, { stayedDraft }) {
    out.value = { ...out.value, stayedDraft };
  }
  /**
   * Publishes `documentId` after the commit if it is in Public; `whole`: `out.value` is it;
   * `chart`: it is a chart, whose answer says when it stayed a draft (`sayStayedDraft`).
   */
  function publishAfter(
    tx,
    out,
    { actor, documentId, requestId, whole, chart = false },
  ) {
    if (
      typeof config.publishPublic !== "function" ||
      typeof tx.afterCommit !== "function"
    )
      return;
    tx.afterCommit(async () => {
      const published = await config.publishPublic({
        actor,
        documentId,
        requestId,
      });
      if (!published) return;
      if (published.stayedDraft) {
        if (chart) sayStayedDraft(out, published);
        return;
      }
      out.etag = tags.aggregateEtag({
        tenantId: c.settings.tenantId,
        kind: "document",
        id: documentId,
        version: String(published.version),
      });
      if (whole)
        out.value = { ...out.value, publicationId: published.publicationId };
    });
  }
  async function executeCommand(tx, { actor, prepared: handle }) {
    const p = prepared.get(handle);
    if (!p || p.actorId !== actor?.id || p.sessionId !== actor?.sessionId)
      throw new StoreError("invalid-input");
    const state = await c.authenticate(tx, actor),
      data = sources.get(p.source);
    if (p.type === "create") {
      // DG-547: the package lock before any document row (repositories `lockPackages`).
      if (p.input.kind === "design-package")
        await tx.designRecords.lockPackages(c.settings.tenantId);
      const owner = p.input.parentDocumentId ?? null;
      await lock(
        tx,
        [
          ...data.documentIds,
          ...(owner === null ? [] : [owner]),
          ...(p.formTable ? [p.formTable] : []),
          // DG-557: a template and all its charts, in one ID order with the sources.
          ...(p.template ? [p.template.id, ...p.template.chartIds] : []),
        ],
        actor,
        state,
      );
      if (p.template) await templateUnmoved(tx, actor, state, p.template);
      const {
        f: createFacts,
        folderId,
        ownerId,
        visibility,
        parentId,
      } = await createPlace(tx, actor, state, p.input, data.valid);
      if (
        parentId !== null &&
        (p.input.kind === "table"
          ? (await tx.documents.ownedTables(parentId)).length >=
            MAX_WORKBOOK_TABLES
          : (await tx.documents.ownedChartIds(parentId)).length >=
            MAX_OWNED_CHARTS)
      )
        throw ownedChartRefused(
          p.input.kind === "table" ? "full-of-tables" : "full",
        );
      await sources.recheck(tx, { actor, state, prepared: p.source });
      // DG-590: decided again under the lock, in the transaction that writes it.
      const formTable = await provenFormTable(sources.load, tx, {
        actor,
        state,
        kind: p.input.kind,
        text: p.input.yaml,
      });
      // DG-129, DG-299: a catalog entry claims its slot anywhere in the
      // Catalog area and has no place in the Public area.
      const place = assetKind(p.input.kind)?.catalog
        ? await catalogPlace(tx, c, state, folderId)
        : null;
      if (place === "public") throw new StoreError("invalid-input");
      // DG-136: a kind is not created below a fixed folder that refuses it;
      // DG-343: the refusal names its rule (the top of Public/Projects),
      // whose slot is read only for a folder that may lie in Public.
      // DG-574: an owned chart is where its parent is.
      if (parentId === null)
        await requireKindsPlaceable(tx, c, state, folderId, [p.input.kind], {
          outsidePublic: !mayBePublic(createFacts, folderId),
        });
      // DG-260: a project file only in a project folder of its homes.
      await profilesPlaceable(tx, c, state, folderId, [p.input.kind]);
      // DG-327, DG-548: a new design's draft, decided again in the transaction that writes it.
      if (p.newDesign) {
        if (p.newDesign.kind === "story-template")
          await tx.presentationTemplates.lockName(p.newDesign.name);
        else if (p.newDesign.kind !== "design-package")
          await tx.designRecords.lockName(p.newDesign.kind, p.newDesign.name);
        if (p.newDesign.folderSystem)
          await designNameFree(tx, p.newDesign.kind, p.newDesign.name);
        else await newDesignAllowed(tx, actor, state, p.newDesign);
      }
      if (p.newPackage) await newPackageAllowed(tx, p.newPackage);
      // DG-145: an Image asset's one image object (createImage), re-read.
      const assetIds = p.assetIds ?? [];
      for (const id of assetIds) await imageObjectHash(tx, id);
      const d = await tx.documents.createWithRevision({
        ...(p.documentId !== undefined ? { id: p.documentId } : {}),
        folderId,
        ownerId,
        title: p.input.title,
        kind: p.input.kind,
        visibility,
        parentDocumentId: parentId,
        catalogSource: p.input.catalogSource ?? null,
        revision: {
          sourceBytes: exactSource(p.input.yaml),
          actorId: actor.id,
          schemaVersion: p.input.schemaVersion,
          rendererVersion: CONTENT_RENDERER,
          summary: "",
          kind: p.revisionKind ?? "edit",
          valid: data.valid,
          diagnostics: data.diagnostics,
          reviewBasePublicationId: null,
          // DG-557: the copies of a template's charts exist before the text that places them
          // is pinned to them, and after the document they belong to.
          dependencies: p.template
            ? () =>
                writeTemplateCharts(
                  tx,
                  actor,
                  p,
                  { id: p.documentId, folderId, ownerId, visibility },
                  data.dependencies,
                )
            : data.dependencies,
          overrideBases: data.overrideBases ?? [],
          manifest: data.manifest.version === 2 ? data.manifest : undefined,
          assetIds,
          ...formTable,
        },
        audit: {
          ...commandAudit(actor, "document.create", p.requestId),
          ...(p.template
            ? {
                details: {
                  templateDocumentId: p.template.id,
                  templatePublicationId: p.template.publicationId,
                },
              }
            : {}),
        },
      });
      if (p.template && assetIds.length)
        await fileCopiedPictures(tx, actor, state, {
          from: {
            documentId: p.template.id,
            revisionId: p.template.revisionId,
          },
          to: d,
          assetIds,
        });
      await auditBrandSwitch(tx, {
        actor,
        kind: p.input.kind,
        before: null,
        after: p.input.yaml,
        document: d,
        requestId: p.requestId,
      });
      if (place === "catalog")
        await claimCatalogSlot(tx, {
          documentId: d.id,
          descriptor: p.input.catalogSource,
          audit: commandAudit(actor, "catalog.write", p.requestId),
        });
      const result = await prove(tx, actor, state, d);
      const created = {
        value: {
          ...documentDto(await withOwner(tx, c.settings.tenantId, result.d)),
          ...(p.template
            ? { templatePublicationId: p.template.publicationId }
            : {}),
        },
        etag: tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: d.id,
          version: String(d.version),
        }),
      };
      // DG-574: an owned chart is published with its parent, not by itself.
      publicPlace.set(
        created,
        parentId === null && mayBePublic(result.f, result.d.folderId),
      );
      return created;
    }
    await lock(
      tx,
      [
        p.documentId,
        ...data.documentIds,
        ...p.initial.baseDocumentIds,
        ...p.initial.assetDocumentIds,
        ...Object.keys(
          p.initial.h.d.lineage
            ? { [p.initial.h.d.lineage.sourceDocumentId]: true }
            : {},
        ),
        // DG-574: the parent a save in Public publishes again, locked with
        // the chart in ID order, as an approval of the parent locks both.
        ...(p.initial.h.d.parentDocumentId
          ? [p.initial.h.d.parentDocumentId]
          : []),
        ...p.initial.listTableIds,
        ...(p.initial.conversionRows ?? []),
        ...(p.initial.formTableId ? [p.initial.formTableId] : []),
      ],
      actor,
      state,
    );
    const h = await head(tx, actor, state, p.documentId);
    preconditions.requireIfMatch({
      ifMatch: p.ifMatch,
      tenantId: c.settings.tenantId,
      kind: "document",
      id: p.documentId,
      lockedVersion: h.d.version,
    });
    if (h.d.headRevisionId !== p.input.expectedRevisionId)
      throw new StoreError("conflict");
    if (
      h.d.folderId !== p.initial.h.d.folderId ||
      h.d.kind !== p.initial.h.d.kind
    )
      throw new StoreError("precondition-failed");
    await checkBase(
      tx,
      actor,
      state,
      h.d,
      p.initial.base,
      p.initial.explicitBase,
    );
    if (p.initial.restore)
      await authorized(tx, actor, state, "history.restore", {
        kind: "document",
        id: p.documentId,
        revisionId: p.initial.restore.id,
      });
    await sources.recheck(tx, { actor, state, prepared: p.source });
    // DG-590: as the create: the table's right, and what an answered form may still change,
    // decided under the lock.
    const formTable = await formSaveAllowed(tx, actor, state, h, p.input.yaml);
    const assetDocumentIds = p.initial.images
      ? await images.recheck(
          tx,
          actor,
          state,
          p.documentId,
          p.initial.images,
          (list) =>
            assets(tx, actor, state, list, h.r, {
              r: p.initial.restore ?? h.r,
            }),
        )
      : await assets(tx, actor, state, p.initial.assetIds, h.r, {
          r: p.initial.restore ?? h.r,
        });
    if (assetDocumentIds.some((id) => !p.initial.assetDocumentIds.includes(id)))
      throw new StoreError("precondition-failed");
    // DG-165: a block revised since the prepare would pin other pictures
    // than the revision links, or a diagram view block would draw another
    // diagram than the revision pins: refused, as a Media delete is (the
    // document row is held FOR UPDATE now, so the pins hook writes exactly
    // these block revisions).
    if (p.initial.images && h.d.kind === "doc") {
      const now = await pinnedBlockFacts(tx, {
        documentId: p.documentId,
        text: p.input.yaml,
        parentRevisionId: h.d.headRevisionId,
        restoredFromRevisionId: p.initial.restore?.id ?? null,
      });
      const views = (list) =>
        list.map((v) => `${v.blockId}:${v.documentId}`).join();
      if (
        now.imageIds.join() !== (p.initial.blockImageIds ?? []).join() ||
        views(now.viewTargets) !== views(p.initial.blockViewTargets ?? [])
      )
        throw new StoreError("precondition-failed");
    }
    // DG-157 (owner decision 10): every picture the new head links is in
    // the document's Media. A picture admitted above that the Media no
    // longer holds (deleted since it was uploaded, or linked by a restored
    // revision) is filed again at the top level as "Picture N". Lock order:
    // the document rows above (FOR UPDATE, id order), then this document's
    // Media lock inside `file`; a Media write takes the row FOR SHARE first,
    // so none runs while the save holds the row and the Media lock is never
    // waited for (docs/managed-platform-contract.md, Document Media).
    const refiled = p.initial.images
      ? await fileMissingPictures(tx, {
          documentId: p.documentId,
          revisionId: h.d.headRevisionId,
          assetIds: p.initial.assetIds,
          createdBy: actor.id,
          createdAt: new Date(state.now).toISOString(),
        })
      : [];
    if (p.component) {
      // A component link lives in diagram-dialect YAML; a catalog entry has none.
      if (assetKind(h.d.kind)?.format !== "atlas-dialect")
        throw new StoreError("invalid-input");
      await authorized(
        tx,
        actor,
        state,
        "component.write",
        { kind: "document", id: p.documentId },
        { targets: [], references: [] },
      );
    }
    let d = await tx.documents.append({
      documentId: p.documentId,
      expectedHeadRevisionId: p.input.expectedRevisionId,
      expectedVersion: h.d.version,
      revision: {
        sourceBytes: exactSource(p.input.yaml),
        actorId: actor.id,
        schemaVersion: p.input.schemaVersion,
        rendererVersion: p.initial.restore?.rendererVersion ?? CONTENT_RENDERER,
        summary: p.input.summary,
        kind: p.revisionKind,
        valid: data.valid,
        diagnostics: data.diagnostics,
        reviewBasePublicationId: p.initial.base,
        restoredFromRevisionId: p.initial.restore?.id ?? null,
        returnedWhiteboardIds: p.initial.returnedIds,
        dependencies: data.dependencies,
        overrideBases: data.overrideBases ?? [],
        manifest: data.manifest.version === 2 ? data.manifest : undefined,
        ...formTable,
        assetIds: p.initial.assetIds,
      },
      audit: {
        ...commandAudit(actor, p.action, p.requestId),
        ...(refiled.length || p.auditDetails
          ? {
              details: {
                ...(refiled.length
                  ? {
                      mediaItemIds: refiled.map((item) => item.id),
                      assetIds: refiled.map((item) => item.assetId),
                    }
                  : {}),
                // DG-609: a confirm names the marks it removed.
                ...p.auditDetails,
              },
            }
          : {}),
      },
    });
    await auditBrandSwitch(tx, {
      actor,
      kind: h.d.kind,
      before: h.r?.yaml ?? null,
      after: p.input.yaml,
      document: d,
      requestId: p.requestId,
    });
    if (p.initial.profile)
      d = await applyProfileSave(tx, {
        actor,
        tenantId: c.settings.tenantId,
        document: d,
        plan: p.initial.profile,
        requestId: p.requestId,
      });
    const result = await prove(tx, actor, state, d);
    const saved = {
      value: await savedRevision(tx, result.d, result.r),
      etag: tags.aggregateEtag({
        tenantId: c.settings.tenantId,
        kind: "document",
        id: d.id,
        version: String(d.version),
      }),
    };
    publicPlace.set(saved, mayBePublic(result.f, result.d.folderId));
    if (result.d.parentDocumentId) ownedSaves.add(saved);
    return saved;
  }
  /**
   * Renames a document (PATCH /api/v1/documents/{id}) in one transaction: session
   * recheck, current `document.write` authority on the document (anyone else, an
   * unknown or a deleted document: `not-found`), the document If-Match on the
   * locked row (`precondition-failed`), then the new title, the `document.rename`
   * audit row and the version advance commit together. The YAML inside the
   * revisions is untouched and no revision is written; no policy change. Returns
   * the document and its new ETag.
   */
  async function rename({ actor, documentId, input, ifMatch, requestId }) {
    requireUuid(documentId);
    validateRequest("RenameDocument", input);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, "document.rename", requestId);
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // DG-301: renaming is an asset Co-owner's, not its Contributor's.
      const named = await head(tx, actor, state, documentId, "document.write", {
        rename: true,
      });
      // DG-260: a project file's title is its `name` (RS-22 §5).
      if (isProfileKind(named.d.kind))
        throw new StoreError(`${profileRule(named.d.kind).code}-rename`);
      const locked = await tx.documents.get(documentId, true);
      await c.refresh(tx, actor, state);
      const expectedVersion = preconditions.requireIfMatch({
        ifMatch,
        tenantId: c.settings.tenantId,
        kind: "document",
        id: documentId,
        lockedVersion: locked.version,
      });
      // DG-523: a legacy title over 512 characters is read in its shown
      // form (its first 511 characters and "…"); sending that form back
      // keeps the stored title rather than cutting it.
      const title = keepsStoredTitle(input.title, locked.title)
        ? locked.title
        : input.title;
      const value = await tx.documents.rename({
        documentId,
        expectedVersion,
        title,
        audit: {
          ...audit,
          details: { title, was: locked.title },
        },
      });
      return {
        value: documentDto(await withOwner(tx, c.settings.tenantId, value)),
        etag: tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: value.id,
          version: String(value.version),
        }),
      };
    });
  }
  /**
   * DG-574, Make a local copy (POST /api/v1/documents/{id}/local-copy): a new
   * chart of `parentDocumentId` with the title of chart `documentId` and
   * exactly the text of its revision `revisionId`, for whoever may read that
   * revision and change that parent. The two charts share nothing afterwards.
   * `revisionKind`: as for `create` (the hosted MCP passes "mcp").
   */
  async function localCopy({
    actor,
    documentId,
    input,
    requestId,
    revisionKind,
  }) {
    requireUuid(documentId);
    const { parentDocumentId, revisionId } = validateRequest(
      "MakeLocalCopy",
      input,
    );
    const { d, r, hasTable } = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        f = await authorized(tx, actor, state, "document.read", {
          kind: "document",
          id: documentId,
          revisionId,
        });
      return {
        d: f.documents[documentId],
        r: f.revisions[revisionId],
        // DG-593: the copy would name the table of the chart it came from.
        hasTable: await tx.documents.hasChartTable(documentId),
      };
    });
    if (d.kind !== OWNED_KIND) throw new StoreError("invalid-input");
    if (hasTable) throw ownedChartRefused("chart-copy");
    const options = { revisionKind: callerKind(revisionKind) };
    return settled(
      actor,
      () =>
        prepareCreate(
          {
            actor,
            input: {
              parentDocumentId,
              title: shownTitle(d.title),
              kind: OWNED_KIND,
              yaml: r.yaml,
              schemaVersion: r.schemaVersion,
              dependencySelections: [],
            },
            requestId,
          },
          options,
        ),
      {},
    );
  }
  /**
   * DG-574, Move to library (POST /api/v1/documents/{id}/move-to-library): the
   * owned chart becomes a chart of the library in its parent's folder, under
   * its If-Match, with its ID, history and publications, so every reference
   * to it still works. It takes the right to change the chart and to add to
   * that folder. Who reached it only through the parent's own sharing no
   * longer does, so it is a policy change. In Public it is published after
   * the commit, as a chart created there is.
   */
  async function moveToLibrary({
    actor,
    documentId,
    input,
    ifMatch,
    requestId,
  }) {
    requireUuid(documentId);
    validateRequest("MoveToLibrary", input);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, "document.library.move", requestId);
    return c.store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor),
          { f, d } = await head(tx, actor, state, documentId),
          parentId = d.parentDocumentId ?? null;
        if (d.kind !== OWNED_KIND) throw new StoreError("invalid-input");
        if (parentId === null) throw ownedChartRefused("not-owned");
        if (d.visibility !== "shared") throw ownedChartRefused("private-copy");
        try {
          await authorized(
            tx,
            actor,
            state,
            "document.create",
            { kind: "folder", id: d.folderId },
            { contentValidated: true },
          );
        } catch (error) {
          if (error instanceof StoreError && error.code === "not-found")
            throw ownedChartRefused("folder");
          throw error;
        }
        await requireKindsPlaceable(tx, c, state, d.folderId, [d.kind], {
          outsidePublic: !mayBePublic(f, d.folderId),
        });
        const locked = await lockDocument(tx, documentId, [parentId]);
        await c.refresh(tx, actor, state);
        const expectedVersion = preconditions.requireIfMatch({
          ifMatch,
          tenantId: c.settings.tenantId,
          kind: "document",
          id: documentId,
          lockedVersion: locked.version,
        });
        if (await tx.documents.publishedInPair(documentId))
          throw ownedChartRefused("linked");
        const value = await tx.documents.leaveParent({
          id: documentId,
          expectedVersion,
          audit: { ...audit, details: { parentDocumentId: parentId } },
        });
        const moved = {
          value: documentDto(await withOwner(tx, c.settings.tenantId, value)),
          etag: tags.aggregateEtag({
            tenantId: c.settings.tenantId,
            kind: "document",
            id: value.id,
            version: String(value.version),
          }),
        };
        if (mayBePublic(f, d.folderId))
          publishAfter(tx, moved, {
            actor,
            documentId,
            requestId,
            whole: true,
            chart: true,
          });
        return moved;
      },
      { policyMutation: true },
    );
  }
  /**
   * DG-343 (safe retries): the retry identity of a keyed create or save, or null without a key.
   * `idempotencyKey` is a UUID; a dry run writes nothing and takes none (`invalid-input`). The
   * key is scoped to tenant, actor and `operation` in the shared `idempotency_results` store, so
   * another person's key never reaches this person's result. The fingerprint is the SHA-256 of
   * the canonical request as the caller sent it (the entry point, the document for a save, the
   * input and the trusted revision kind); `ifMatch` and `requestId` are not part of it, as an
   * approval's are not.
   */
  function retryFor(actor, operation, idempotencyKey, dryRun, request) {
    if (idempotencyKey === undefined) return null;
    requireUuid(idempotencyKey);
    if (dryRun === true) throw new StoreError("invalid-input");
    const tenantId = c.settings.tenantId,
      actorId = actor?.id;
    requireUuid(actorId);
    let text;
    try {
      text = canonicalMetadata({
        version: 1,
        tenantId,
        actorId,
        operation,
        ...request,
      });
    } catch (cause) {
      throw new StoreError("invalid-input", { cause });
    }
    return {
      identity: { tenantId, actorId, operation, key: idempotencyKey },
      fingerprint: `sha256:${createHash("sha256").update(text).digest("hex")}`,
      // DG-504: a key over the input as sent (the HTTP Idempotency-Key),
      // not over a trusted caller's request (the hosted MCP's arguments).
      sentInput: Object.hasOwn(request, "input"),
    };
  }
  /**
   * DG-343: what a keyed command's fingerprint covers: the input as sent, or, from a trusted server
   * caller, `idempotencyRequest` (a plain object: the hosted MCP tool's name and arguments) under
   * its own name, so the two never match each other. Without a key it is unused.
   */
  function retried(input, idempotencyRequest) {
    if (idempotencyRequest === undefined) return { input };
    if (
      idempotencyRequest === null ||
      typeof idempotencyRequest !== "object" ||
      Array.isArray(idempotencyRequest)
    )
      throw new StoreError("invalid-input");
    return { request: idempotencyRequest };
  }
  /** Charges `bytes` of idempotency metadata to the request's read budget (as image add does). */
  function chargeMetadata(state, bytes) {
    if (BigInt(bytes) > BigInt(state.readBudget.metadataBytes))
      throw new StoreError("capacity-exceeded");
    state.readBudget.metadataBytes = (
      BigInt(state.readBudget.metadataBytes) - BigInt(bytes)
    ).toString();
  }
  /**
   * The stored binding for `retry`, or null. `locked`: inside the writing transaction, behind the
   * key's advisory lock. Read through the store's bounded calls (`lockOnly`, `getBounded`), which
   * size the record before reading it and charge it to the request's metadata budget, as an image
   * add's are. The same key with another request is `conflict` (409), as an image add's or an
   * approval's is. For a key over the input as sent (the HTTP header) it is marked
   * `idempotency: true` (not enumerable), so the HTTP routes answer 409 `idempotency-conflict`
   * (DG-504); an MCP key's stays plain `conflict`. A malformed record is `unavailable`.
   */
  async function storedBinding(tx, state, retry, locked) {
    if (locked) await tx.idempotency.lockOnly(retry.identity);
    const stored = await tx.idempotency.getBounded({
      ...retry.identity,
      maxBytes: state.readBudget.metadataBytes,
    });
    chargeMetadata(state, stored.metadataBytes);
    const record = stored.record;
    if (!record) return null;
    if (record.fingerprint !== retry.fingerprint)
      throw retry.sentInput
        ? Object.defineProperty(new StoreError("conflict"), "idempotency", {
            value: true,
          })
        : new StoreError("conflict");
    return contentBinding(retry.identity.operation, record.result);
  }
  /** Records the committed create's or save's binding in the same transaction. */
  async function storeBinding(tx, state, retry, result) {
    const create = retry.identity.operation === CONTENT_CREATE_OPERATION,
      binding = contentBinding(retry.identity.operation, {
        version: 1,
        documentId: create ? result.value.id : result.value.documentId,
        ...(create ? {} : { revisionId: result.value.id }),
        ...(create && result.value.templatePublicationId !== undefined
          ? { templatePublicationId: result.value.templatePublicationId }
          : {}),
      });
    const written = await tx.idempotency.putBounded({
      ...retry.identity,
      fingerprint: retry.fingerprint,
      result: binding,
      maxBytes: state.readBudget.metadataBytes,
    });
    chargeMetadata(state, written.metadataBytes);
  }
  /** DG-587: workbooks, decided as every other create, save and move here is. */
  const workbooks = createWorkbookServices({
    c,
    config,
    tags,
    preconditions,
    rendererVersion: CONTENT_RENDERER,
    authorized,
    head,
    lock,
    prove,
    publishAfter,
    mayBePublic,
    requireKindsPlaceable,
    retryFor,
    storedBinding,
    storeBinding,
    toDocument: async (tx, d) =>
      documentDto(await withOwner(tx, c.settings.tenantId, d)),
    // A dry run: every step runs and its answer is taken out before all of it is rolled back.
    rehearsed: async (dryRun, run) => {
      if (dryRun !== true) return run((_tx, answer) => answer());
      let planned;
      try {
        await run(async (tx, answer) => {
          planned = await answer();
          await tx.checkDeferredConstraints();
          throw new DryRunRollback();
        });
      } catch (error) {
        if (!(error instanceof DryRunRollback)) throw error;
        return planned;
      }
      throw new StoreError("unavailable");
    },
    createTemplate: (args) => createTableTemplate(args),
  });
  /**
   * The first answer for a key, read again as the caller under current authority: a create's
   * document (`document.read`) or a save's revision (`history.read` on that revision), with the
   * document's current ETag, as an image add's replay is. A person who can no longer read it gets
   * the uniform `not-found`, never the stored result.
   */
  async function replayed(tx, actor, state, retry, binding) {
    const { documentId, revisionId } = binding,
      create = retry.identity.operation === CONTENT_CREATE_OPERATION,
      f = await authorized(
        tx,
        actor,
        state,
        create ? "document.read" : "history.read",
        {
          kind: "document",
          id: documentId,
          ...(create ? {} : { revisionId }),
        },
      ),
      d = f.documents[documentId];
    return {
      value: create
        ? {
            ...documentDto(await withOwner(tx, c.settings.tenantId, d)),
            ...(binding.templatePublicationId === undefined
              ? {}
              : { templatePublicationId: binding.templatePublicationId }),
          }
        : await savedRevision(tx, d, f.revisions[revisionId]),
      etag: tags.aggregateEtag({
        tenantId: c.settings.tenantId,
        kind: "document",
        id: documentId,
        version: String(d.version),
      }),
    };
  }
  /** A keyed command's earlier result, looked up (and replayed) before anything is prepared. */
  async function earlierResult(actor, retry) {
    if (!retry) return null;
    // A replay answers a write's result, so it is refused during read-only outage grace
    // (`effect: "mutation"`, session-read-only) as the write itself would be.
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor, { effect: "mutation" }),
        binding = await storedBinding(tx, state, retry, false);
      return binding ? replayed(tx, actor, state, retry, binding) : null;
    });
  }
  /**
   * Commits a prepared command. A dry run executes every step of the same transaction (locks,
   * authorization, the source recheck, the repository's own writes and checks, and the
   * deferred constraint checks COMMIT would run) and then rolls it back: `{dryRun: true, valid, diagnostics}` of the content it would have stored,
   * or the error the save would have raised.
   */
  async function run(
    actor,
    handle,
    { dryRun = false, retry = null, after = null } = {},
  ) {
    const p = prepared.get(handle);
    try {
      return await c.store.transaction(
        async (tx) => {
          // DG-343: concurrent duplicates serialize on the key's lock; the second replays.
          let state;
          if (retry) {
            state = await c.authenticate(tx, actor);
            const earlier = await storedBinding(tx, state, retry, true);
            if (earlier) return replayed(tx, actor, state, retry, earlier);
          }
          const result = await execute(tx, { actor, prepared: handle });
          // DG-629: what the caller records with the created document, in its transaction.
          if (after) await after(tx, result);
          if (retry) await storeBinding(tx, state, retry, result);
          if (!dryRun) return result;
          await tx.checkDeferredConstraints();
          throw new DryRunRollback();
        },
        { policyMutation: p.policyMutation, registry: p.registry === true },
      );
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error;
      const { valid, diagnostics } = sources.get(p.source);
      // DG-317: positioned in the text the caller sent, as a refusal's are.
      return {
        dryRun: true,
        ...validateManagedModel("Validation", {
          valid,
          diagnostics: p.insertions?.length
            ? diagnosticsInSent(diagnostics, p.insertions)
            : diagnostics,
        }),
      };
    }
  }
  /**
   * DG-275: prepares (`prepare()`) and commits a command, and does both once more when the only
   * refusal was a catalog registration namespace that changed between its capture and its commit
   * (an administrator's Public read registers each catalog file it converts). The new attempt
   * captures, inspects, authorizes and rechecks everything again under the new namespace, so it is
   * exactly the save made a moment later; every other refusal, and a namespace still changing
   * after NAMESPACE_ATTEMPTS attempts, is returned as it is. DG-557: a template published again
   * in between is the second such refusal, unless the caller named its publication.
   */
  async function settled(actor, prepare, options) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run(actor, await prepare(), options);
      } catch (error) {
        const templateMoved = templateMoves.has(error);
        if (!templateMoved && !namespaceChanged(error)) throw error;
        // The caller named no publication, so there is no precondition to tell it about.
        if (attempt >= NAMESPACE_ATTEMPTS)
          throw templateMoved ? new StoreError("conflict") : error;
      }
    }
  }
  /**
   * Private copy of an authorized publication. It is placed in the copier's
   * Personal area (DG-75 owner decision, batch 5): the Personal root by
   * default, for every kind (DG-297; a catalog entry's copy is its author's
   * own version of that catalog file anywhere in Personal), provisioned on
   * first need, or `destinationFolderId`, naming a
   * folder of the copier's own Personal tree that the copier currently owns
   * (the `copy.create` policy; anything else is 404 `not-found`). The route
   * adapter (routes/copies.mjs) maps the contract's optional
   * `CreateCopy.destinationFolderId` to that argument; a body destination
   * without the same argument is refused rather than ignored. The root is
   * provisioned only after the source publication is readable, so a refused
   * copy writes nothing.
   */
  async function copy(args) {
    closedInput(args, ["actor", "input", "requestId", "destinationFolderId"]);
    const { actor, input: request, requestId } = args;
    const input = structuredClone(validateRequest("CreateCopy", request));
    if (
      input.destinationFolderId !== undefined &&
      input.destinationFolderId !== args.destinationFolderId
    )
      throw new StoreError("invalid-input");
    return copyPublication({
      actor,
      input,
      requestId,
      destination: args.destinationFolderId,
      // DG-584: the copy asks "with rows" or "empty" for a table, and only for a table.
      tableRows: { rows: input.rows },
    });
  }
  /**
   * DG-326 (RS-27 concept §4.1): a new private draft of a design, from its latest or an earlier
   * version, for whoever may change its section: `copy.create` with the `designDraft` evidence.
   * It is a private copy in every other respect, except that its base is always the design's
   * current publication, whichever version its text came from, so its proposal is not stale at
   * once. Its author bumps the version, and approval refuses one not above the current.
   */
  /**
   * What a client tells its author about a draft of a design of `kind`, based on its publication
   * `base`, its text taken from `source` (the source revision's text). DG-547: also of a theme
   * package; `packageDraftId` is the package draft a draft of a packaged design belongs to.
   */
  async function draftVersions(
    tx,
    { kind, base, source, packageDraftId = null },
  ) {
    const [row] = await tx.designRecords.publications([base]);
    const texts = await tx.designRecords.revisionTexts(
      row ? [row.revisionId] : [],
    );
    const versionOf = (text) =>
      (kind === "design-package"
        ? parsePackage(text ?? "").manifest
        : designIdentity(kind, text)
      )?.version ?? null;
    return {
      kind,
      basePublicationId: base,
      sourceVersion: versionOf(source),
      currentVersion: versionOf(texts.get(row?.revisionId)),
      packageDraftId,
    };
  }
  async function designDraft(args) {
    closedInput(args, ["actor", "input", "requestId"]);
    const { actor, input: request, requestId } = args;
    const input = structuredClone(
      validateRequest("CreateDesignDraft", request),
    );
    if (input.newPackage)
      return newPackageDraft({
        actor,
        requestId,
        ...input.newPackage,
        folderId: input.folderId ?? null,
        basedOn: input.basedOn ?? null,
      });
    if (input.asNew)
      return copiedAsNew({
        actor,
        requestId,
        packageId: input.packageId,
        publicationId: input.sourcePublicationId,
        ...input.asNew,
        folderId: input.folderId ?? null,
      });
    if (input.newTheme)
      return newDesignDraft({
        actor,
        requestId,
        kind: "theme",
        ...input.newTheme,
        text: newThemeText,
      });
    if (input.packageDraftId)
      return addedPackageDesign({
        actor,
        requestId,
        packageDraftId: input.packageDraftId,
        ...(input.newStoryDesign
          ? {
              kind: "story-template",
              ...input.newStoryDesign,
              text: newStoryDesignText,
            }
          : {
              kind: "document-design",
              ...input.newDocumentDesign,
              text: ({ name, label, theme }) =>
                newDocumentDesignText({
                  name,
                  label,
                  theme,
                  family: input.newDocumentDesign.family ?? "plain",
                }),
            }),
      });
    if (input.newStoryDesign)
      return newDesignDraft({
        actor,
        requestId,
        kind: "story-template",
        ...input.newStoryDesign,
        text: newStoryDesignText,
      });
    if (input.newDocumentDesign)
      return newDesignDraft({
        actor,
        requestId,
        kind: "document-design",
        ...input.newDocumentDesign,
        text: ({ name, label }) =>
          newDocumentDesignText({
            name,
            label,
            family: input.newDocumentDesign.family ?? "plain",
          }),
      });
    if (input.packageId)
      return (
        await packageDraft({ actor, packageId: input.packageId, requestId })
      ).answer;
    const source = await packagedSource(actor, input.sourcePublicationId);
    if (source?.memberDocumentId)
      return memberDraft({ actor, input, requestId, ...source });
    if (source)
      return (
        await packageDraft({
          actor,
          packageId: source.packageId,
          requestId,
          input,
        })
      ).answer;
    return copyPublication({ actor, input, requestId, design: true });
  }
  /**
   * DG-547: what draft publication `publicationId` asks for: `{ packageId }` of a theme package,
   * `{ packageId, memberDocumentId }` of a design in one, or null of any other document.
   */
  async function packagedSource(actor, publicationId) {
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const f = await authorized(tx, actor, state, "publication.read", {
        kind: "publication",
        id: publicationId,
      });
      const d = f.documents[f.publications[publicationId].documentId];
      if (d.kind === "design-package") return { packageId: d.id };
      if (!DESIGN_RECORD_KINDS.includes(d.kind)) return null;
      const membership = (
        await tx.designRecords.packageMemberships([d.id])
      ).get(d.id);
      return membership
        ? { packageId: membership.packageDocumentId, memberDocumentId: d.id }
        : null;
    });
  }
  /** Whether the actor may change the designs of section `folderId`. */
  const mayDraftIn = (tx, actor, state, folderId) =>
    mayChangeDesigns(
      (action, resource) => authorized(tx, actor, state, action, resource),
      { actor, state, folderId },
    );
  /**
   * DG-547: theme package `packageId` when the actor may start a draft of it: they may change
   * the section of the package or of at least one of its members. Anyone else gets not-found, as
   * for an unknown id. Each member draft then needs that member's own section, and approval
   * needs every changed member's, so a story design owner proposes a story design change without
   * owning the theme.
   */
  async function draftablePackage(tx, actor, state, packageId) {
    const f = await authorized(tx, actor, state, "document.read", {
      kind: "document",
      id: packageId,
    });
    const d = f.documents[packageId];
    if (d.kind !== "design-package" || !d.publicationId)
      throw new StoreError("not-found");
    await refuseFolderSystemDraft(tx, state, d);
    const members = await tx.designRecords.packageMemberDocuments(packageId);
    for (const folderId of new Set([
      d.folderId,
      ...members.map((m) => m.folderId),
    ]))
      if (await mayDraftIn(tx, actor, state, folderId)) return d;
    throw new StoreError("not-found");
  }
  /**
   * DG-611: refuses a private draft of package document `d` (a `document.read` fact) when it is a
   * design system in a folder (`inFolderSystemPlace`): 400 `invalid-input` with rule
   * `folder-design-system-in-place`. Its owner and editors change the package and its designs
   * where they lie and publish them in place (review-services.mjs `publishFolderSystem`); a
   * private copy could never be proposed back (`submitFacts` takes only the package itself). Asked
   * only of someone who may read the package, so it tells nothing an unknown ID would not, and
   * before anything is written.
   */
  async function refuseFolderSystemDraft(tx, state, d) {
    if (
      d.folderId &&
      inFolderSystemPlace(await areaSlotsOf(tx, c, state, d.folderId))
    )
      throw placementRefused(FOLDER_SYSTEM_IN_PLACE_RULE);
  }
  /** DG-547: the `DesignDraft` answer of the actor's existing private draft `documentId`. */
  async function openDraftAnswer(tx, actor, state, documentId, packageDraftId) {
    const { d, r } = await head(tx, actor, state, documentId);
    const texts = await tx.designRecords.revisionTexts([
      d.lineage.sourceRevisionId,
    ]);
    return {
      value: validateManagedModel("DesignDraft", {
        id: d.id,
        documentId: d.id,
        authorId: d.authorId,
        lineage: d.lineage,
        ...(await draftVersions(tx, {
          kind: d.kind,
          base: r.reviewBasePublicationId,
          source: texts.get(d.lineage.sourceRevisionId),
          packageDraftId,
        })),
      }),
      etag: tags.aggregateEtag({
        tenantId: c.settings.tenantId,
        kind: "document",
        id: d.id,
        version: String(d.version),
      }),
      // Not part of the answer's value: this draft was already open.
      existing: true,
    };
  }
  /**
   * DG-547 (RS-41 build plan 2026-12-06 §4): the actor's draft of theme package `packageId`:
   * their newest one based on its current version, else a new one. `{ documentId, answer }`.
   * Decided before anything is written, and again under the package lock, where a second call at
   * the same time finds the first one's draft.
   * DG-611: a design system in a folder has no private draft (`draftablePackage` refuses it).
   */
  async function packageDraft({ actor, packageId, requestId, input = {} }) {
    commandAudit(actor, "copy.create", requestId);
    const open = async (tx, state) => {
      const d = await draftablePackage(tx, actor, state, packageId);
      const [documentId] = await tx.designRecords.packageDraftsOf({
        packageDocumentId: packageId,
        ownerId: actor.id,
        basePublicationId: d.publicationId,
      });
      return {
        publicationId: d.publicationId,
        answer: documentId
          ? await openDraftAnswer(tx, actor, state, documentId, null)
          : null,
      };
    };
    const found = await c.store.read(async (tx) =>
      open(tx, await c.authenticate(tx, actor)),
    );
    const answer =
      found.answer ??
      (await copyPublication({
        actor,
        input: {
          ...(input.title === undefined ? {} : { title: input.title }),
          sourcePublicationId: input.sourcePublicationId ?? found.publicationId,
        },
        requestId,
        design: true,
        packaged: {
          existing: async (tx, state) => (await open(tx, state)).answer,
        },
      }));
    return { documentId: answer.value.documentId, answer };
  }
  /**
   * DG-547: the actor's draft of packaged design `memberDocumentId`, inside their draft of its
   * theme package (`packageDraftId`). Both open when they do not exist yet; an open member draft
   * is answered as it is, whichever version was asked for, so a draft never loses its text. The
   * member's own section decides, before the package draft is made.
   */
  async function memberDraft({
    actor,
    input,
    requestId,
    packageId,
    memberDocumentId,
  }) {
    commandAudit(actor, "copy.create", requestId);
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const f = await authorized(tx, actor, state, "document.read", {
        kind: "document",
        id: memberDocumentId,
      });
      // DG-611: a design of a design system in a folder is changed where it lies, as its package.
      const p = await authorized(tx, actor, state, "document.read", {
        kind: "document",
        id: packageId,
      });
      await refuseFolderSystemDraft(tx, state, p.documents[packageId]);
      if (
        !(await mayDraftIn(
          tx,
          actor,
          state,
          f.documents[memberDocumentId].folderId,
        ))
      )
        throw new StoreError("not-found");
    });
    const { documentId: packageDraftId } = await packageDraft({
      actor,
      packageId,
      requestId,
    });
    const existing = async (tx, state) => {
      const row = (
        await tx.designRecords.packageDraftMembers(packageDraftId)
      ).find((m) => m.memberDocumentId === memberDocumentId);
      if (!row) return null;
      if (!row.live)
        throw Object.assign(new StoreError("template-version-refused"), {
          lead: "This design cannot be opened.",
          reasons: [
            "Your draft of this design is in the Trash. Restore it there, then open it again.",
          ],
        });
      return openDraftAnswer(
        tx,
        actor,
        state,
        row.memberDraftId,
        packageDraftId,
      );
    };
    return (
      (await c.store.read(async (tx) =>
        existing(tx, await c.authenticate(tx, actor)),
      )) ??
      copyPublication({
        actor,
        input,
        requestId,
        design: true,
        packaged: {
          existing,
          packageDraftId,
          record: (tx, memberDraftId) =>
            tx.designRecords.insertPackageDraftMember({
              packageDraftId,
              memberDocumentId,
              memberDraftId,
            }),
        },
      })
    );
  }
  /**
   * DG-547: the live theme package document that declares `name`, or null. DG-548: `drafts`
   * counts every person's draft too, so two people never start one name; without it only a
   * package published, or lying in Design › Themes, counts (a person's draft is theirs).
   */
  async function packageNamed(tx, name, { drafts }) {
    const docs = await tx.designRecords.followerCandidates({
      kind: "design-package",
      limit: MAX_DESIGN_BATCH,
    });
    if (docs.length > MAX_DESIGN_BATCH)
      throw new StoreError("capacity-exceeded");
    const counted = docs.filter((d) => drafts || inDesignArea(d));
    const texts = await tx.designRecords.revisionTexts(
      counted.map((d) => d.revisionId),
    );
    return (
      counted.find(
        (d) =>
          parsePackage(texts.get(d.revisionId) ?? "").manifest?.package ===
          name,
      )?.documentId ?? null
    );
  }
  /**
   * DG-547: the backfill's new theme package document named `name` is created under the package
   * lock (repositories `lockPackages`), so two passes never both create one. A package document
   * of that name already there (published, or one another pass made) is refused as `conflict`
   * carrying its id (`packageDocumentId`); the backfill uses that one.
   */
  async function newPackageAllowed(tx, { name }) {
    if (typeof name !== "string") throw new StoreError("invalid-input");
    await tx.designRecords.lockPackages(c.settings.tenantId);
    const taken = await packageNamed(tx, name, { drafts: false });
    if (taken)
      throw Object.assign(new StoreError("conflict"), {
        packageDocumentId: taken,
      });
  }
  /**
   * DG-327, DG-548: whether the actor may start designs of `kinds` now, in `tx`: the Design
   * section of every one exists and the actor may change it (`designDraftDecision`, as a draft
   * of a design there). Anyone else gets not-found.
   */
  async function designSectionsAllowed(tx, actor, state, kinds) {
    const root = await tx.folders.designRoot();
    const children = root ? await tx.folders.slotChildren(root.id) : {};
    for (const slot of new Set(kinds.map((k) => DESIGN_SECTIONS[k].slot))) {
      const section = children[slot];
      if (!section) throw new StoreError("not-found");
      const facts = await authorized(tx, actor, state, "folder.read", {
        kind: "folder",
        id: section.id,
      });
      requireDecision(
        designDraftDecision({
          actor,
          folderId: section.id,
          facts,
          now: state.now,
        }),
      );
    }
  }
  /**
   * DG-327, DG-548: refuses `name` for a new design of `kind` when a live one declares it, in
   * its head or its current publication (drafts count, wherever they are), or it is reserved
   * (base, a name the organization pack reserves, a built-in page layout). The refusal's
   * `sentence` is for the person who chose the name.
   */
  async function designNameFree(tx, kind, name) {
    const { noun, code } = DESIGN_SECTIONS[kind];
    const inUse = `Another ${noun} already uses the name ${name}. Choose another name.`;
    const declared = async (declaredName) =>
      (await tx.designRecords.designNameTexts(kind, name)).some(
        (text) => declaredName(text) === name,
      );
    // DG-611: `follow` is the front-matter word for the folder's design system.
    let sentence = followNameRefusal(name, noun);
    if (sentence) throw Object.assign(new StoreError(code), { sentence });
    if (kind === "theme")
      sentence = Object.hasOwn(RESERVED_THEME_NAMES, name)
        ? RESERVED_THEME_NAMES[name]
        : (await tx.designRecords.themeNameTexts(name)).some(
              (text) => declaredThemeName(text) === name,
            )
          ? inUse
          : null;
    else if (kind === "design-package")
      sentence = (await packageNamed(tx, name, { drafts: true }))
        ? inUse
        : null;
    else if (kind === "story-template")
      sentence = (await declared(declaredStoryDesignName)) ? inUse : null;
    else
      sentence =
        ["plain", "whitepaper"].includes(name) ||
        (await declared(declaredDocumentDesignName))
          ? inUse
          : null;
    if (sentence) throw Object.assign(new StoreError(code), { sentence });
  }
  /**
   * Both of the above for one design. The section comes first, so someone who may not draft
   * there learns nothing about names.
   */
  async function newDesignAllowed(tx, actor, state, { kind, name }) {
    await designSectionsAllowed(tx, actor, state, [kind]);
    await designNameFree(tx, kind, name);
  }
  /**
   * The `DesignDraft` of a design that was never published: no source and no version yet.
   * DG-629: a copy's draft also names the publication it was copied from (`copiedFrom`).
   */
  const firstDraftAnswer = (
    actor,
    kind,
    created,
    packageDraftId = null,
    copiedFrom = null,
  ) => ({
    value: validateManagedModel("DesignDraft", {
      id: created.value.id,
      documentId: created.value.id,
      authorId: actor.id,
      lineage: null,
      kind,
      basePublicationId: null,
      sourceVersion: null,
      currentVersion: null,
      packageDraftId,
      ...(copiedFrom ? { copiedFromPublicationId: copiedFrom } : {}),
    }),
    etag: created.etag,
  });
  /**
   * DG-629 (migration 169): records the source of each copied design draft in `rows`
   * `[{ documentId, publicationId, sourceDocumentId }]` (the draft, the publication it was copied
   * from and that publication's document), inside the transaction that created the drafts. A
   * copy of a copied design keeps the first source: the one recorded for the copied document, or
   * for the draft it was published from. Answers a Map of draft id to the recorded source.
   */
  async function recordCopySources(tx, rows) {
    const first = await tx.designRecords.copySources(
      rows.map((row) => row.sourceDocumentId),
      { published: true },
    );
    const recorded = rows.map((row) => ({
      documentId: row.documentId,
      sourcePublicationId: first.get(row.sourceDocumentId) ?? row.publicationId,
    }));
    await tx.designRecords.insertCopySources(recorded);
    return new Map(
      recorded.map((row) => [row.documentId, row.sourcePublicationId]),
    );
  }
  /**
   * DG-327, DG-548: the draft of a new design `name`, its text `text({ name, label })`. Refused
   * before the Personal root is provisioned, so a refusal writes nothing; then the internal
   * design create makes the unlinked design in the actor's Personal root, deciding the section
   * and the name again in its own transaction.
   */
  async function newDesignDraft({
    actor,
    requestId,
    kind,
    name,
    label: given,
    text,
    copiedFrom = null,
  }) {
    const label = given.trim();
    commandAudit(actor, "copy.create", requestId);
    await c.store.read(async (tx) =>
      newDesignAllowed(tx, actor, await c.authenticate(tx, actor), {
        kind,
        name,
      }),
    );
    const manifest = text({ name, label });
    const personal = (await ensurePersonalRoot(c, { actor, requestId })).value;
    let recorded = null;
    const created = await settled(
      actor,
      () =>
        prepareCreateTemplate({
          actor,
          folderId: personal.id,
          title: label,
          manifest,
          requestId,
          kind,
          newDesign: name,
        }),
      copiedFrom
        ? {
            after: async (tx, made) => {
              recorded = (
                await recordCopySources(tx, [
                  { documentId: made.value.id, ...copiedFrom },
                ])
              ).get(made.value.id);
            },
          }
        : undefined,
    );
    return firstDraftAnswer(actor, kind, created, null, recorded);
  }
  /**
   * DG-551: a new, empty story or document design `name` inside the actor's open package draft
   * `packageDraftId`, on the package's own theme. The draft's text names it at its first version
   * and the design is the draft's member, as every new design of a package is; both are written
   * in one transaction under the package lock, or neither. The actor must own the design's
   * section. The package's version stays the person's to raise.
   */
  async function addedPackageDesign({
    actor,
    requestId,
    packageDraftId,
    kind,
    name,
    label: given,
    text,
  }) {
    const label = given.trim();
    commandAudit(actor, "copy.create", requestId);
    const plan = async (tx, state) => {
      const d = (
        await authorized(tx, actor, state, "document.read", {
          kind: "document",
          id: packageDraftId,
        })
      ).documents[packageDraftId];
      if (!isOwnPackageDraft(d, actor.id)) throw new StoreError("not-found");
      await newDesignAllowed(tx, actor, state, { kind, name });
      const before =
        (await tx.designRecords.revisionTexts([d.headRevisionId])).get(
          d.headRevisionId,
        ) ?? "";
      const refused = (reason) =>
        Object.assign(new StoreError("template-version-refused"), {
          lead: "The design was not added to the theme package.",
          reasons: [reason],
        });
      const { manifest } = parsePackage(before);
      if (!manifest)
        throw refused(
          "This theme package has errors. Fix them in its Source first.",
        );
      const source = d.lineage
        ? await tx.documents.get(d.lineage.sourceDocumentId)
        : null;
      const { r } = await head(tx, actor, state, packageDraftId);
      if (source && source.publicationId !== r.reviewBasePublicationId)
        throw refused(
          "This theme package has a newer version than this draft started from. Open a new package draft and add the design there.",
        );
      const members = packageMembers(manifest);
      if (members.length >= MAX_PACKAGE_MEMBERS)
        throw refused(
          `A theme package names at most ${MAX_PACKAGE_MEMBERS} designs.`,
        );
      const after = withMemberVersions(before, [
        { kind, name, version: "1.0.0" },
      ]);
      if (after === null || after === before)
        throw refused(
          after === null
            ? "This theme package's text cannot take a new design. Change it in its Source first."
            : `This theme package already names a design ${name}. Choose another name.`,
        );
      return {
        after,
        theme: members.find((m) => m.kind === "theme")?.name,
      };
    };
    const { theme } = await c.store.read(async (tx) =>
      plan(tx, await c.authenticate(tx, actor)),
    );
    const personal = (await ensurePersonalRoot(c, { actor, requestId })).value;
    const manifest = text({ name, label, theme });
    for (let attempt = 1; ; attempt++) {
      const handle = await prepareCreateTemplate({
        actor,
        folderId: personal.id,
        title: label,
        manifest,
        requestId,
        kind,
        newDesign: name,
      });
      try {
        return await c.store.transaction(async (tx) => {
          const state = await c.authenticate(tx, actor);
          await tx.designRecords.lockPackages(c.settings.tenantId);
          const now = await plan(tx, state);
          if (now.theme !== theme) throw new StoreError("conflict");
          const created = await execute(tx, { actor, prepared: handle });
          await tx.designRecords.insertPackageDraftMember({
            packageDraftId,
            memberDocumentId: created.value.id,
            memberDraftId: created.value.id,
          });
          await saveDraftText(tx, {
            actor,
            documentId: packageDraftId,
            text: now.after,
            requestId,
          });
          return firstDraftAnswer(actor, kind, created, packageDraftId);
        });
      } catch (error) {
        // As `settled`: the catalog changed between the capture and the commit.
        if (attempt >= NAMESPACE_ATTEMPTS || !namespaceChanged(error))
          throw error;
      }
    }
  }
  /**
   * DG-548: an empty theme package: a theme, a story design and a document design, all `name`.
   * DG-611: in folder `folderId` when given (a design system in a folder), else in the Personal
   * root as a draft of an official one.
   */
  async function newPackageDraft({
    actor,
    requestId,
    name,
    label: given,
    folderId = null,
    basedOn = null,
  }) {
    const label = given.trim();
    commandAudit(actor, "copy.create", requestId);
    // DG-611-c: "Start from" an official design system: the new theme extends its theme.
    if (basedOn !== null && folderId === null)
      throw new StoreError("invalid-input");
    const extendsTheme =
      basedOn === null ? undefined : await officialTheme(actor, basedOn);
    return startPackage({
      actor,
      requestId,
      name,
      label,
      folderId,
      ...newPackageTexts({ name, label, extendsTheme }),
    });
  }
  /**
   * DG-609: a design system started from an imported file (`ImportDesignSystem`): the start
   * `newPackageDraft` makes ("Empty, from Base", the same `name`, `label`, `folderId` and
   * `basedOn` with the same refusals), with the file's values written into its texts
   * (design-import.mjs `importedPackageTexts`), through the one `startPackage` transaction.
   * The file is read here and never stored. A PDF is read through the convert service
   * (`convertFile`; its refusal keeps its own answer). The pictures the new theme names are put
   * in the theme artwork store by that same transaction (DG-609 D5), so a start that fails
   * stores none. Answers `{ value: { system, report }, etag }`.
   */
  async function importDesignSystem(args) {
    closedInput(args, ["actor", "input", "requestId"]);
    const { actor, input: request, requestId } = args;
    // The request check bounds every string at 4,000,000 characters, which a file of about
    // 2.9 MiB passes in base64. So it sees a short stand-in for the file; the file itself is
    // checked where it is read (design-import.mjs `importFile`: base64, 5 MiB, else 413).
    validateRequest(
      "ImportDesignSystem",
      typeof request?.file === "string" && request.file.length >= 4
        ? { ...request, file: "AAAA" }
        : request,
    );
    const input = structuredClone(request);
    const label = input.label.trim();
    const folderId = input.folderId ?? null;
    const basedOn = input.basedOn ?? null;
    commandAudit(actor, "copy.create", requestId);
    if (basedOn !== null && folderId === null)
      throw new StoreError("invalid-input");
    // The person, the place and the names are decided before the file is read: a refused
    // import reads nothing, asks no reader service and stores no picture.
    await startAllowed({
      actor,
      name: input.name,
      members: newPackageTexts({ name: input.name, label }).members,
      folderId,
    });
    const extendsTheme =
      basedOn === null ? undefined : await officialTheme(actor, basedOn);
    const imported = await extractImport(input, {
      extractors: importExtractors,
      context: { convert: convertFile },
    });
    imported.pictures = await storeImportedPictures({
      actor,
      requestId,
      pictures: imported.pictures,
    });
    const { report, ...texts } = importedPackageTexts({
      name: input.name,
      label,
      extendsTheme,
      imported,
    });
    // Only the pictures the new theme names are stored, each distinct picture once.
    const theme = texts.members.find((m) => m.kind === "theme");
    const named = new Set(theme ? themeArtworkHashes(theme.text) : []);
    const artwork = new Map();
    for (const picture of Array.isArray(imported.pictures)
      ? imported.pictures
      : []) {
      const hash =
        typeof picture?.image === "string" ? picture.image.slice(7) : "";
      if (
        named.has(hash) &&
        picture.bytes instanceof Uint8Array &&
        typeof picture.mediaType === "string" &&
        !artwork.has(hash)
      )
        artwork.set(hash, {
          hash,
          mediaType: picture.mediaType,
          bytes: picture.bytes,
        });
    }
    const started = await startPackage({
      actor,
      requestId,
      name: input.name,
      label,
      folderId,
      ...texts,
      artwork: [...artwork.values()],
    });
    return {
      value: { system: started.value, report },
      ...(started.etag === undefined ? {} : { etag: started.etag }),
    };
  }
  /**
   * DG-609 picture step (D5): the pictures an extractor took from a PowerPoint or PDF
   * (`[{ slug, label, format, mediaType, kind, bytes, safe? }]`), checked and addressed
   * (design-import.mjs `preparedImportPictures`), answered as `[{ slug, label, image, format,
   * kind, mediaType, bytes }]` with each picture's `sha256:` key, so `importedPackageTexts`
   * places them as artwork and logos. Nothing is written here: `startPackage` puts the ones
   * the theme names in its own transaction, beside the documents, so a refused or failed start
   * stores none. A picture a check refuses is left out and its row reported as not imported.
   * DESIGN.md names pictures by slug only and brings none. A test passes its own as
   * `config.storeImportedPictures`; an answer without `bytes` stores nothing.
   */
  async function importPictures({ pictures }) {
    return preparedImportPictures(pictures);
  }
  /**
   * DG-609: confirms the imported values the marks `keys` name (`[{ part, key }]`, or `"all"`)
   * in design system `documentId`'s package text: the marks go, every other line stays, and the
   * text is saved as the next revision under the same `document.write` a save needs, audited as
   * `design.checks.confirm` with the confirmed marks. The one way a mark leaves the text
   * (`prepareSave` refuses any other save that changes them). `expectedRevisionId`, when given,
   * must be the head (else `conflict`). A mark the text does not hold, or a document that is no
   * design system, is `invalid-input`. Answers `{ value: DesignChecksConfirmation, etag }`.
   */
  async function confirmDesignChecks(args) {
    closedInput(args, ["actor", "documentId", "input", "requestId"]);
    const { actor, documentId, input: request, requestId } = args;
    requireUuid(documentId);
    const input = structuredClone(
      validateRequest("ConfirmDesignChecks", request),
    );
    commandAudit(actor, CHECKS_CONFIRM_ACTION, requestId);
    // Confirming an imported value is a person's act (owner decision 2026-12-05): never a key's.
    // Refused as not-found, as a key's other person-only requests are (home-access.mjs,
    // design-transfer-services.mjs); `forbidden` has no route mapping and would answer 503.
    if (actor?.credential === API_KEY_CREDENTIAL)
      throw new StoreError("not-found");
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor),
        h = await head(tx, actor, state, documentId);
      if (h.d.kind !== "design-package") throw new StoreError("invalid-input");
      if (
        input.expectedRevisionId !== undefined &&
        input.expectedRevisionId !== h.d.headRevisionId
      )
        throw new StoreError("conflict");
      const { text, confirmed } = withoutChecks(h.r.yaml, input.keys);
      const handle = await prepareSave(
        {
          actor,
          documentId,
          input: {
            expectedRevisionId: h.d.headRevisionId,
            yaml: text,
            schemaVersion: h.r.schemaVersion,
            summary: "Imported values confirmed",
            dependencySelections: [],
          },
          ifMatch: tags.aggregateEtag({
            tenantId: c.settings.tenantId,
            kind: "document",
            id: documentId,
            version: String(h.d.version),
          }),
          requestId,
        },
        {
          tx,
          checksConfirm: true,
          action: CHECKS_CONFIRM_ACTION,
          auditDetails: {
            confirmed: confirmed.map(({ part, key }) => ({ part, key })),
          },
        },
      );
      const saved = await execute(tx, { actor, prepared: handle });
      return {
        value: {
          documentId,
          revisionId: saved.value.id,
          confirmed,
          open: packageChecks(text),
        },
        ...(saved.etag === undefined ? {} : { etag: saved.etag }),
      };
    });
  }
  /**
   * DG-611-c: the theme name of official design system `packageId` a new design system in a
   * folder starts from (`basedOn`). A package the actor may not read (`document.read` on it and
   * `publication.read` on its current publication), one in the Trash, a document of another
   * kind or one never published is `not-found`; a readable package outside the Design area (a
   * person's or a folder's design system) is `invalid-input`, as is one holding no theme.
   */
  async function officialTheme(actor, packageId) {
    requireUuid(packageId);
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const f = await authorized(tx, actor, state, "document.read", {
        kind: "document",
        id: packageId,
      });
      const d = f.documents[packageId];
      if (
        d?.kind !== "design-package" ||
        d.deletedAt != null ||
        !d.publicationId
      )
        throw new StoreError("not-found");
      const p = (
        await authorized(tx, actor, state, "publication.read", {
          kind: "publication",
          id: d.publicationId,
        })
      ).publications?.[d.publicationId];
      // The policy load answers the publication it authorized; a missing one is unknown here.
      if (!p?.revisionId) throw new StoreError("not-found");
      if (
        !(await areaSlotsOf(tx, c, state, d.folderId)).includes("design-root")
      )
        throw new StoreError("invalid-input");
      const text =
        (await tx.designRecords.revisionTexts([p.revisionId])).get(
          p.revisionId,
        ) ?? "";
      const { manifest } = parsePackage(designDraftText(text).text);
      const theme = manifest
        ? packageMembers(manifest).find((m) => m.kind === "theme")
        : undefined;
      if (typeof theme?.name !== "string")
        throw new StoreError("invalid-input");
      return theme.name;
    });
  }
  /**
   * DG-611 (RS-50 output 2026-12-19 §1): where a design system in a folder may be started, decided
   * before anything is written: a folder the actor reads (else the policy's `not-found`) outside
   * the Design area and the Catalog (`invalid-input`). Public is refused with its own rule
   * (`folder-design-system-public`) unless an administrator's brand setting allows it (DG-610). The
   * create itself decides `document.create` there, and the kinds' placement again, when it writes.
   */
  async function folderSystemPlace(tx, actor, state, folderId) {
    await authorized(tx, actor, state, "folder.read", {
      kind: "folder",
      id: folderId,
    });
    const slots = await areaSlotsOf(tx, c, state, folderId);
    // DG-610: Public follows the workspace's `folderSystemsPublic` setting (off by default);
    // when it is on, the kinds' placement below and at the create still decides.
    if (
      slots.includes("public-root") &&
      !(await brandSettingsIn(tx, c.settings.tenantId)).folderSystemsPublic
    )
      throw placementRefused(FOLDER_SYSTEM_PUBLIC_RULE);
    if (slots.includes("design-root") || slots.includes("catalog-root"))
      throw new StoreError("invalid-input");
  }
  /**
   * DG-609: whether `actor` may start design system `name` with `members` (in `folderId`, or in the
   * Personal root as an official draft), decided before anything is read from a file or written:
   * the folder's place (`folderSystemPlace`) or the Design sections, and every name free.
   * `startPackage` decides it first, and an import before it reads its file.
   */
  async function startAllowed({ actor, name, members, folderId = null }) {
    if (folderId !== null) requireUuid(folderId);
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (folderId !== null)
        await folderSystemPlace(tx, actor, state, folderId);
      else
        await designSectionsAllowed(tx, actor, state, [
          "design-package",
          ...members.map((m) => m.kind),
        ]);
      await designNameFree(tx, "design-package", name);
      for (const m of members) await designNameFree(tx, m.kind, m.name);
    });
  }
  /**
   * DG-548: the draft of a theme package that does not exist yet: the package text `text` and a
   * draft of each of its designs `members` (`[{ kind, name, title, text }]`), all in the actor's
   * Personal root, in one transaction under the package lock: every document or none. The actor
   * must own the section of every kind in it, and every name must be free. Answers the package
   * draft; each design is its own member of it (`insertPackageDraftMember`).
   * DG-611: with `folderId`, every document is made in that folder instead (`folderSystemPlace`),
   * and no Design section is asked: a design system in a folder is its owner's, not the Design
   * owners'. The names stay one namespace with the official designs.
   * DG-609 D5: `artwork` (`[{ hash, mediaType, bytes }]`, checked pictures the theme member's
   * text names) counts as held when that text is checked, and is put in the theme artwork store
   * inside the same transaction, before the documents, each new picture audited as a theme
   * artwork upload of the new theme (as the upload route audits one): all of it or nothing.
   */
  async function startPackage({
    actor,
    requestId,
    name,
    label,
    text,
    members,
    folderId = null,
    artwork = [],
    copiedFrom = null,
  }) {
    await startAllowed({ actor, name, members, folderId });
    const available = artwork.map((picture) => [
      picture.hash,
      { mediaType: picture.mediaType, byteLength: picture.bytes.length },
    ]);
    const pictureAudit = artwork.length
      ? commandAudit(actor, THEME_ARTWORK_UPLOAD_ACTION, requestId)
      : null;
    const home =
      folderId ?? (await ensurePersonalRoot(c, { actor, requestId })).value.id;
    const parts = [
      ...members,
      { kind: "design-package", name, title: label, text },
    ];
    for (let attempt = 1; ; attempt++) {
      const handles = [];
      for (const part of parts)
        handles.push(
          await prepareCreateTemplate({
            actor,
            folderId: home,
            title: part.title,
            manifest: part.text,
            requestId,
            kind: part.kind,
            newDesign: part.name,
            folderSystem: folderId !== null,
            ...(part.kind === "theme" && available.length
              ? { artwork: available }
              : {}),
          }),
        );
      try {
        return await c.store.transaction(async (tx) => {
          await c.authenticate(tx, actor);
          await tx.designRecords.lockPackages(c.settings.tenantId);
          const fresh = [];
          if (artwork.length && !tx.themeArtwork)
            throw new StoreError("unavailable");
          for (const picture of artwork) {
            const stored = await tx.themeArtwork.put({
              tenantId: c.settings.tenantId,
              mediaType: picture.mediaType,
              bytes: picture.bytes,
              actorId: actor.id,
              requestId,
            });
            if (stored.hash !== picture.hash)
              throw new StoreError("invalid-input");
            if (stored.created) fresh.push({ ...picture, stored });
          }
          const created = [];
          for (const handle of handles)
            created.push(await execute(tx, { actor, prepared: handle }));
          const themeId =
            created[parts.findIndex((p) => p.kind === "theme")]?.value?.id;
          for (const { stored, bytes } of fresh)
            await tx.audit.append({
              ...pictureAudit,
              resourceId: themeId,
              details: {
                image: `sha256:${stored.hash}`,
                mediaType: stored.mediaType,
                byteLength: bytes.length,
              },
            });
          // DG-629: a copy records the publication each draft was copied from.
          const recorded = copiedFrom
            ? await recordCopySources(
                tx,
                parts.flatMap((part, i) => {
                  const from =
                    part.kind === "design-package"
                      ? copiedFrom.package
                      : copiedFrom.members.get(`${part.kind}\u0000${part.was}`);
                  return from
                    ? [{ documentId: created[i].value.id, ...from }]
                    : [];
                }),
              )
            : null;
          const own = created.pop();
          for (const member of created)
            await tx.designRecords.insertPackageDraftMember({
              packageDraftId: own.value.id,
              memberDocumentId: member.value.id,
              memberDraftId: member.value.id,
            });
          return firstDraftAnswer(
            actor,
            "design-package",
            own,
            null,
            recorded?.get(own.value.id) ?? null,
          );
        });
      } catch (error) {
        // As `settled`: the catalog changed between the capture and the commit.
        if (attempt >= NAMESPACE_ATTEMPTS || !namespaceChanged(error))
          throw error;
      }
    }
  }
  /**
   * DG-548: a published design or theme package as a separate one named `name`: publication
   * `publicationId`, or the current one of package `packageId`. Nothing of it points back: a new
   * draft with version 1.0.0 and no source, proposed like any new design. The original stays as
   * it is. A package's copy has a draft of every design it holds, under new names
   * (design-start.mjs `copiedNames`); a single design keeps the theme it names.
   */
  async function copiedAsNew({
    actor,
    requestId,
    packageId,
    publicationId,
    name,
    label: given,
    folderId = null,
  }) {
    const label = given.trim();
    commandAudit(actor, "copy.create", requestId);
    // DG-611-c: a package copied into folder `folderId` is a design system in that folder
    // (`startPackage` decides the folder and `document.create` there), so no Design section is
    // asked; a single design is never copied into a folder.
    if (folderId !== null) requireUuid(folderId);
    const refused = (reason) =>
      Object.assign(new StoreError("template-version-refused"), {
        lead: "This theme package cannot be copied.",
        reasons: [reason],
      });
    const source = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const published = async (id) => {
        const f = await authorized(tx, actor, state, "publication.read", {
          kind: "publication",
          id,
        });
        const p = f.publications[id];
        return {
          kind: f.documents[p.documentId].kind,
          revision: p.revisionId,
          // DG-629: what the copy records as its source.
          from: { publicationId: id, sourceDocumentId: p.documentId },
        };
      };
      let id = publicationId;
      if (packageId !== undefined) {
        const f = await authorized(tx, actor, state, "document.read", {
          kind: "document",
          id: packageId,
        });
        const d = f.documents[packageId];
        if (d.kind !== "design-package" || !d.publicationId)
          throw new StoreError("not-found");
        id = d.publicationId;
      }
      const from = await published(id);
      if (!Object.hasOwn(DESIGN_SECTIONS, from.kind))
        throw new StoreError("not-found");
      const text = async (revision) =>
        designDraftText(
          (await tx.designRecords.revisionTexts([revision])).get(revision) ??
            "",
        ).text;
      if (from.kind !== "design-package")
        return {
          kind: from.kind,
          text: await text(from.revision),
          from: from.from,
        };
      const { manifest } = parsePackage(await text(from.revision));
      if (!manifest) throw new StoreError("not-found");
      const members = await tx.designRecords.packageReleaseMembers([id]);
      if (folderId === null)
        await designSectionsAllowed(tx, actor, state, [
          from.kind,
          ...members.map((m) => m.kind),
        ]);
      const texts = new Map();
      const sources = new Map();
      for (const m of members) {
        const member = await published(m.memberPublicationId);
        texts.set(`${m.kind}\u0000${m.name}`, await text(member.revision));
        sources.set(`${m.kind}\u0000${m.name}`, member.from);
      }
      return {
        kind: from.kind,
        manifest,
        texts,
        copiedFrom: { package: from.from, members: sources },
      };
    });
    if (source.kind !== "design-package" && folderId !== null)
      throw new StoreError("invalid-input");
    if (source.kind !== "design-package")
      return newDesignDraft({
        actor,
        requestId,
        kind: source.kind,
        name,
        label,
        copiedFrom: source.from,
        text: () => {
          const text = copiedDesignText(source.kind, source.text, {
            name,
            label,
          });
          if (text === null)
            throw refused(
              "This design's text cannot be read, so it was not copied.",
            );
          return text;
        },
      });
    const long = tooLongName(
      copiedNames(packageMembers(source.manifest), {
        was: source.manifest.package,
        name,
      }),
    );
    if (long !== null)
      throw refused(
        `A design of this package would be named ${long}, which is longer than 64 characters. Choose a shorter name.`,
      );
    const copy = copiedPackageTexts(source.manifest, source.texts, {
      name,
      label,
    });
    if (copy.failed.length)
      throw refused(
        "One of this package's designs cannot be read, so the package was not copied.",
      );
    return startPackage({
      actor,
      requestId,
      name,
      label,
      text: copy.text,
      members: copy.members,
      folderId,
      copiedFrom: source.copiedFrom,
    });
  }
  /**
   * The private copy every copy and draft is. DG-547: `packaged` of a theme package draft or of a
   * member draft in one: `existing(tx, state)`, called first under the package lock, decides who
   * may and answers the draft another call made meanwhile (or null); `record(tx, documentId)`
   * files a member draft under `packageDraftId`. A package is drafted by the owners of any
   * of its sections, so `existing` decides instead of the source folder's draft rule.
   */
  async function copyPublication(args) {
    const commit = await prepareCopy(args);
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, args.actor);
      return commit(tx, state);
    });
  }
  /** The pictures of a copied board, under their names there, in the copy's own Media. */
  async function fileCopiedPictures(tx, actor, state, { from, to, assetIds }) {
    const named = await sourceMediaNames(tx, c, actor, state, from);
    await fileIntoMedia(tx, {
      documentId: to.id,
      revisionId: to.headRevisionId,
      pictures: assetIds.map((assetId) => ({
        assetId,
        name: named.get(assetId) ?? null,
      })),
      createdBy: actor.id,
      createdAt: new Date(state.now).toISOString(),
    });
  }
  /**
   * DG-542 (product decision 2026-12-18): a whiteboard's own copy, POST
   * /api/v1/documents/{id}/copy. Whoever reads the board copies the version they
   * read (its head as GET /documents/{id} answers it, else its current publication)
   * into their own Personal area: private, with no origin, so no proposal leads
   * back. Its pictures are filed into the copy's own Media. The charts the board
   * owns and the copier may read are cloned with new IDs, and the copy's
   * placements name the clones; a chart the copier may not read is not cloned, so
   * its placement keeps naming the original and stays restricted for them. Nothing
   * else a placement names is copied: the copy names the same documents.
   */
  async function copyWhiteboard({ actor, documentId, input, requestId }) {
    requireUuid(documentId);
    const { title } = validateRequest("CopyWhiteboard", input ?? {});
    commandAudit(actor, "copy.create", requestId);
    const checks = readChecks(c);
    const sourceOf = (read) =>
      read.source === "head"
        ? { kind: "document", id: read.d.id, revisionId: read.d.headRevisionId }
        : { kind: "publication", id: read.d.publicationId };
    /** The board and the charts the caller reads, each with the revision they read. */
    async function readSources(tx, state) {
      const board = await checks.readAccess(tx, actor, state, documentId);
      if (assetKind(board.d.kind)?.format !== "whiteboard")
        throw new StoreError("invalid-input");
      if (!board.revision) throw new StoreError("store-unavailable");
      if (await tx.documents.hasChartTable(documentId))
        throw ownedChartRefused("board-copy");
      const charts = [];
      for (const id of [...(await ownedChartsOf(tx, board.d))].sort()) {
        try {
          const read = await ownReads.readAccess(tx, actor, state, id);
          if (read.revision && read.d.kind === OWNED_KIND) charts.push(read);
        } catch (error) {
          if (error?.code !== "not-found") throw error;
        }
      }
      return { board, charts };
    }
    const same = (a, b) =>
      a.board.source === b.board.source &&
      a.board.revision.id === b.board.revision.id &&
      a.board.d.folderId === b.board.d.folderId &&
      a.charts.length === b.charts.length &&
      a.charts.every(
        (x, i) =>
          x.d.id === b.charts[i].d.id &&
          x.source === b.charts[i].source &&
          x.revision.id === b.charts[i].revision.id,
      );
    const initial = await c.store.read(async (tx) =>
      readSources(tx, await c.authenticate(tx, actor)),
    );
    exactSource(initial.board.revision.yaml);
    const destinationFolderId = (
      await ensurePersonalRoot(c, { actor, requestId })
    ).value.id;
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await lock(
        tx,
        [documentId, ...initial.charts.map((x) => x.d.id)],
        actor,
        state,
      );
      const f = await authorized(
        tx,
        actor,
        state,
        "copy.create",
        sourceOf(initial.board),
        { authorId: actor.id, destinationFolderId },
      );
      const now = await readSources(tx, state);
      if (!same(initial, now)) throw new StoreError("precondition-failed");
      const { board, charts } = now,
        r = board.revision;
      await requireKindsPlaceable(
        tx,
        c,
        state,
        destinationFolderId,
        [board.d.kind],
        {
          outsidePublic: !mayBePublic(f, destinationFolderId),
        },
      );
      await profilesPlaceable(tx, c, state, destinationFolderId, [
        board.d.kind,
      ]);
      // Each clone a new ID, named in the copy's text in place of the original's, at the
      // same length; a text that cannot be rebound exactly keeps every original.
      const ids = Object.fromEntries(charts.map((x) => [x.d.id, randomUUID()]));
      const rebound = rebindAssets(r.yaml, ids);
      const cloned = rebound === null ? [] : charts,
        text = rebound?.text ?? r.yaml;
      const d = await tx.documents.createWithRevision({
        folderId: destinationFolderId,
        ownerId: actor.id,
        title: title ?? `${shownTitle(board.d.title).slice(0, 493)} (copy)`,
        kind: board.d.kind,
        visibility: "private",
        catalogSource: null,
        revision: {
          sourceBytes: text === r.yaml ? r.sourceBytes : exactSource(text),
          actorId: actor.id,
          schemaVersion: r.schemaVersion,
          rendererVersion: r.rendererVersion,
          summary: "",
          valid: r.valid,
          diagnostics: r.diagnostics,
          reviewBasePublicationId: null,
          dependencies: r.dependencies,
          overrideBases: [],
          manifest: r.manifest?.version === 2 ? r.manifest : undefined,
          assetIds: r.assetIds,
        },
        audit: commandAudit(actor, "copy.create", requestId),
      });
      if (r.assetIds.length)
        await fileCopiedPictures(tx, actor, state, {
          from: { documentId, revisionId: r.id },
          to: d,
          assetIds: r.assetIds,
        });
      for (const chart of cloned) {
        const cr = chart.revision;
        await tx.documents.createWithRevision({
          id: ids[chart.d.id],
          folderId: destinationFolderId,
          ownerId: actor.id,
          title: chart.d.title,
          kind: OWNED_KIND,
          visibility: "private",
          parentDocumentId: d.id,
          catalogSource: null,
          revision: {
            sourceBytes: cr.sourceBytes,
            actorId: actor.id,
            schemaVersion: cr.schemaVersion,
            rendererVersion: cr.rendererVersion,
            summary: "",
            valid: cr.valid,
            diagnostics: cr.diagnostics,
            reviewBasePublicationId: null,
            dependencies: cr.dependencies,
            overrideBases: [],
            manifest: cr.manifest?.version === 2 ? cr.manifest : undefined,
            assetIds: cr.assetIds,
          },
          audit: commandAudit(actor, "copy.create", requestId),
        });
      }
      const result = await prove(tx, actor, state, d);
      return {
        value: documentDto(await withOwner(tx, c.settings.tenantId, result.d)),
        etag: tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: d.id,
          version: String(result.d.version),
        }),
      };
    });
  }
  /**
   * DG-584 (owner decision 2026-12-19): a copy "with" rows copies the table's current rows,
   * which only someone with draft access reads (table-row-services.mjs `readable`: the rows
   * API's own rule). Anyone else, a reader of the publication only among them, is refused
   * `not-found`, as the rows routes answer them, before anything is written; "empty" stays
   * theirs. Decided before `rowsAtPublication`, so such a reader learns nothing of the head.
   *
   * DG-591 (supervisor decision 2026-12-31): who may read the rows but not download the table
   * takes no copy of them either (`rows-copy-not-allowed`), by the download's own rule
   * (`decideTaking`): the switch of the topmost document, never against its owners. Asked last,
   * so who may not read the rows learns nothing of the switch.
   */
  async function rowsReadable(tx, actor, state, tableRows, documentId) {
    if (tableRows?.rows !== "with") return;
    const resource = { kind: "document", id: documentId };
    const f = await c.load(tx, actor, state, "document.read", resource);
    const d = f.documents?.[documentId];
    if (!d) throw new StoreError("not-found");
    c.decide(f, actor, state.now, "document.read", {
      ...resource,
      revisionId: d.headRevisionId,
    });
    const access = effectiveDocumentAccess({
      facts: f,
      actor,
      now: state.now,
      documentId,
    });
    if (draftAccess(access, d, actor.id) === null)
      throw new StoreError("not-found");
    await decideTaking(
      c,
      tx,
      { actor, state, f, documentId },
      () => new StoreError("rows-copy-not-allowed"),
    );
  }
  /**
   * DG-584 (RS-45 contract §4.3: a publication shows the state it was made of): a table's copy
   * "with" rows copies the rows as they are now, which are the publication's own only while the
   * publication's definition text is the table's head text. The revision ids may differ (an
   * approved suggestion publishes the copy's revision, and a head may hold a save that left the
   * definition as it was), so the stored texts are compared. A copy "with" rows of any other
   * publication is refused (`rows-not-at-publication`) and writes nothing; "empty" copies it as
   * it always may.
   */
  async function rowsAtPublication(tx, tableRows, publication, document) {
    if (tableRows?.rows !== "with") return;
    if (publication.revisionId === document.headRevisionId) return;
    const texts = await tx.designRecords.revisionTexts([
      publication.revisionId,
      document.headRevisionId,
    ]);
    const published = texts.get(publication.revisionId);
    if (
      published === undefined ||
      published !== texts.get(document.headRevisionId)
    )
      throw new StoreError("rows-not-at-publication");
  }
  /**
   * The reads of `copyPublication` (who may, the source, the Personal root), answering
   * `commit(tx, state)`, which makes the copy in a write transaction whose `state` its caller
   * authenticated there. DG-551: a bundle import commits several copies in one transaction;
   * `packaged.packageDraftId` is read at the commit, so it may name a draft made just before.
   */
  async function prepareCopy({
    actor,
    input,
    requestId,
    destination,
    design = false,
    packaged = null,
    tableRows = null,
  }) {
    commandAudit(actor, "copy.create", requestId);
    const named =
      destination === undefined ? undefined : requireUuid(destination);
    const ofPackage = packaged !== null && !packaged.record;
    const evidence = design && !ofPackage ? { designDraft: true } : {};
    const initial = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        f = await authorized(tx, actor, state, "publication.read", {
          kind: "publication",
          id: input.sourcePublicationId,
        }),
        p = f.publications[input.sourcePublicationId],
        d = f.documents[p.documentId],
        r = f.revisions[p.revisionId];
      if (named !== undefined)
        await authorized(
          tx,
          actor,
          state,
          "copy.create",
          { kind: "publication", id: p.id },
          { authorId: actor.id, destinationFolderId: named },
        );
      if (design && !ofPackage) {
        // Refused before the Personal root is provisioned: a refused draft writes nothing.
        requireDecision(
          designDraftDecision({
            actor,
            folderId: d.folderId,
            facts: f,
            now: state.now,
          }),
        );
        if (!DESIGN_RECORD_KINDS.includes(d.kind))
          throw new StoreError("not-found");
      }
      // DG-584: a table's copy names its rows ("with" or "empty"); any other kind's names
      // none. Decided after the read, so a source the caller may not read stays not-found. A
      // path that cannot ask (a design or package draft: `tableRows` null) never copies a
      // table, so no table is copied without its owner choosing what happens to its rows.
      if (
        (assetKind(d.kind)?.format === "table") !==
        (tableRows?.rows !== undefined)
      )
        throw new StoreError("invalid-input");
      // DG-588: the copy would open without the tables, which are documents of their own.
      if (
        d.kind === "workbook" &&
        (await tx.documents.ownedTables(d.id)).length
      )
        throw ownedChartRefused("workbook-copy");
      if (d.kind === OWNED_KIND && (await tx.documents.hasChartTable(d.id)))
        throw ownedChartRefused("chart-copy");
      await rowsReadable(tx, actor, state, tableRows, d.id);
      await rowsAtPublication(tx, tableRows, p, d);
      // DG-590: a copy of a form asks the same table, so it needs the right to that table.
      const { formTableId } = await provenFormTable(sources.load, tx, {
        actor,
        state,
        kind: d.kind,
        text: r.yaml,
      });
      return {
        p,
        d,
        r,
        locks: [
          ...Object.keys(f.documents),
          ...(formTableId ? [formTableId] : []),
        ].sort(),
      };
    });
    exactSource(initial.r.yaml);
    // Without a chosen folder every kind lands at the Personal root
    // (DG-297): nothing is sorted by kind.
    const destinationFolderId =
      named ?? (await ensurePersonalRoot(c, { actor, requestId })).value.id;
    return async (tx, state) => {
      if (packaged) {
        // The package lock before any document row (repositories `lockPackages`).
        await tx.designRecords.lockPackages(c.settings.tenantId);
        const made = await packaged.existing(tx, state);
        if (made) return made;
      }
      await lock(tx, initial.locks, actor, state);
      const f = await authorized(
          tx,
          actor,
          state,
          "copy.create",
          { kind: "publication", id: initial.p.id },
          { authorId: actor.id, destinationFolderId, ...evidence },
        ),
        p = f.publications[initial.p.id],
        target = f.documents[p.documentId],
        r = f.revisions[p.revisionId];
      if (
        target.folderId !== initial.d.folderId ||
        p.revisionDocumentId !== initial.p.revisionDocumentId ||
        p.revisionId !== initial.p.revisionId ||
        r.contentHash !== initial.r.contentHash ||
        Object.keys(f.documents).some((id) => !initial.locks.includes(id))
      )
        throw new StoreError("precondition-failed");
      // DG-584, DG-591: rechecked under the lock: the caller's access, the download switch and
      // the table's head may have changed since the read.
      await rowsReadable(tx, actor, state, tableRows, target.id);
      await rowsAtPublication(tx, tableRows, p, target);
      // DG-136: a copy is not placed below a fixed folder refusing its kind;
      // DG-343: the refusal names its rule (the top of Public/Projects),
      // whose slot is read only for a destination that may lie in Public.
      // Defensive: the copy policy already refuses every Public destination
      // (`not-found`) before this, so the Projects-top rule is not reached
      // by a copy today; it stays should that policy ever widen.
      await requireKindsPlaceable(
        tx,
        c,
        state,
        destinationFolderId,
        [target.kind],
        { outsidePublic: !mayBePublic(f, destinationFolderId) },
      );
      // DG-260: a copied project file keeps the profile placement rules.
      await profilesPlaceable(tx, c, state, destinationFolderId, [target.kind]);
      const origin = {
        sourceDocumentId: p.documentId,
        sourcePublicationId: p.id,
        sourceRevisionId: p.revisionId,
      };
      // DG-328: a design draft starts without the build's "do not edit" header; the source
      // revision keeps it (revisions are immutable). DG-317: a Markdown document's copy has
      // every heading's id (its source revision stays as it is), its diagnostics moved with
      // the ids. Any other copy is the exact source.
      const ided = design ? null : storedHeadingIds(target.kind, r.yaml);
      const first = design
        ? designDraftText(r.yaml, r.diagnostics)
        : {
            text: ided.text,
            diagnostics: diagnosticsInStored(r.diagnostics, ided.insertions),
          };
      // DG-590: the copy's table, decided again under the lock.
      const formTable = await provenFormTable(sources.load, tx, {
        actor,
        state,
        kind: target.kind,
        text: first.text,
      });
      // DG-586: a table that points to itself points to the copy in the copy.
      const copyId =
        assetKind(target.kind)?.format === "table" ? randomUUID() : undefined;
      if (copyId)
        first.text = first.text.replace(
          new RegExp(`(\\btable:\\s*["']?ws/)${p.documentId}\\b`, "gi"),
          `$1${copyId}`,
        );
      const d = await tx.documents.createWithRevision({
        ...(copyId ? { id: copyId } : {}),
        folderId: destinationFolderId,
        ownerId: actor.id,
        title:
          input.title ??
          `${(p.displayMetadata.status === "recorded"
            ? p.displayMetadata.title
            : "Published document"
          ).slice(0, 500)} ${design ? "(draft)" : "(copy)"}`,
        kind: target.kind,
        visibility: "private",
        origin,
        catalogSource: target.catalogSource,
        revision: {
          sourceBytes:
            first.text === r.yaml ? r.sourceBytes : exactSource(first.text),
          actorId: actor.id,
          schemaVersion: r.schemaVersion,
          rendererVersion: r.rendererVersion,
          summary: "",
          valid: r.valid,
          diagnostics: first.diagnostics,
          reviewBasePublicationId: design
            ? (target.publicationId ?? p.id)
            : p.id,
          dependencies: r.dependencies,
          // DG-138: a copy carries its source revision's override bases unchanged.
          overrideBases: tx.overrideBases
            ? await tx.overrideBases.list(r.id)
            : [],
          manifest: r.manifest.version === 2 ? r.manifest : undefined,
          assetIds: r.assetIds,
          // DG-165: the publication's blocks, filed into the copy's own Blocks.
          pinsFromRevisionId: r.id,
          ...formTable,
        },
        audit: commandAudit(actor, "copy.create", requestId),
      });
      // DG-157 (owner decision 8), DG-536: a copy of a Markdown document or a whiteboard gets a
      // Media holding exactly the pictures its text links, at the top level,
      // named as the source's Media names them when the copier may see that
      // Media (`sourceMediaNames`: only the pictures this publication links
      // are read), else "Picture N". Sub-folders and unused pictures stay
      // with the source.
      if (assetKind(target.kind)?.ownedMedia && r.assetIds.length) {
        const named = await sourceMediaNames(tx, c, actor, state, {
          documentId: p.documentId,
          revisionId: p.revisionId,
        });
        await fileIntoMedia(tx, {
          documentId: d.id,
          revisionId: d.headRevisionId,
          pictures: r.assetIds.map((assetId) => ({
            assetId,
            name: named.get(assetId) ?? null,
          })),
          createdBy: actor.id,
          createdAt: new Date(state.now).toISOString(),
        });
      }
      await auditBrandSwitch(tx, {
        actor,
        kind: target.kind,
        before: null,
        after: first.text,
        document: d,
        requestId,
      });
      await packaged?.record?.(tx, d.id);
      // DG-584: the table's rows, as the copy asked, in this transaction: a refusal of the row
      // store rolls the whole copy back.
      if (tableRows?.rows !== undefined)
        await copyTableRows({
          tx,
          actor,
          fromDocumentId: p.documentId,
          toDocumentId: d.id,
          rows: tableRows.rows,
        });
      await prove(tx, actor, state, d);
      return {
        value: validateManagedModel(design ? "DesignDraft" : "Copy", {
          id: d.id,
          documentId: d.id,
          authorId: actor.id,
          lineage: origin,
          ...(design
            ? await draftVersions(tx, {
                kind: target.kind,
                base: target.publicationId ?? p.id,
                source: r.yaml,
                packageDraftId: packaged?.packageDraftId ?? null,
              })
            : {}),
        }),
        etag: tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: d.id,
          version: String(d.version),
        }),
      };
    };
  }
  /**
   * DG-551: saves `text` as the next revision of the actor's draft `documentId`, inside the
   * caller's write transaction `tx` (so it also saves a draft made there). Answers the save's
   * value, `valid` and `diagnostics` among it: a private draft saves invalid text too.
   */
  async function saveDraftText(
    tx,
    { actor, documentId, text, requestId, revisionKind },
  ) {
    const d = await tx.documents.get(documentId);
    const handle = await prepareSave(
      {
        actor,
        documentId,
        input: {
          expectedRevisionId: d.headRevisionId,
          yaml: text,
          schemaVersion: assetKind(d.kind).schemaVersion,
          summary: "",
          dependencySelections: [],
        },
        ifMatch: tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: documentId,
          version: String(d.version),
        }),
        requestId,
      },
      { tx, revisionKind: callerKind(revisionKind) },
    );
    return (await execute(tx, { actor, prepared: handle })).value;
  }
  /** DG-587: a create in every respect, of the one workbook text the server wrote itself. */
  async function createTableTemplate({
    revisionKind,
    idempotencyKey,
    idempotencyRequest,
    ...args
  }) {
    const options = {
      revisionKind: callerKind(revisionKind),
      tableTemplate: true,
    };
    const retry = retryFor(
      args.actor,
      CONTENT_CREATE_OPERATION,
      idempotencyKey,
      false,
      {
        entry: "table-template",
        ...retried(args.input, idempotencyRequest),
        revisionKind: options.revisionKind ?? null,
      },
    );
    const earlier = await earlierResult(args.actor, retry);
    if (earlier) return earlier;
    return settled(args.actor, () => prepareCreate(args, options), {
      dryRun: false,
      retry,
    });
  }
  const services = {
    designDraft,
    // DG-609: a design system from an imported file, and the confirm of its marks.
    importDesignSystem,
    confirmDesignChecks,
    localCopy,
    moveToLibrary,
    // DG-587: tables that belong together (workbook-services.mjs).
    createWorkbook: workbooks.createWorkbook,
    prepareImportedWorkbook: workbooks.prepareImported,
    addTables: workbooks.addTables,
    aroundTable: workbooks.aroundTable,
    standAlone: workbooks.standAlone,
    describeTables: workbooks.describe,
    saveTableTemplate: workbooks.saveTemplate,
    ownTableTemplates: workbooks.ownTemplates,
    // `revisionKind` (DG-212) is set by trusted server callers only (the
    // hosted MCP passes "mcp"); no route forwards it.
    // `idempotencyKey` (DG-343): optional; see retryFor. The same key with the same request
    // replays the first create's document, read again as the caller.
    // `idempotencyRequest` (DG-343, trusted server callers only: the hosted MCP passes the tool's
    // own arguments): with a key, what the fingerprint covers instead of `input`, so a retry whose
    // derived text differs (new heading or step ids, a republished template) still replays; see
    // retryFor.
    async create({
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
      ...args
    }) {
      if (dryRun !== undefined && typeof dryRun !== "boolean")
        throw new StoreError("invalid-input");
      closedInput(args, ["actor", "input", "requestId"]);
      const options = {
        revisionKind: callerKind(revisionKind),
        headingIds: true,
      };
      const retry = retryFor(
        args.actor,
        CONTENT_CREATE_OPERATION,
        idempotencyKey,
        dryRun,
        {
          entry: "document",
          ...retried(args.input, idempotencyRequest),
          revisionKind: options.revisionKind ?? null,
        },
      );
      const earlier = await earlierResult(args.actor, retry);
      if (earlier) return earlier;
      return settled(args.actor, () => prepareCreate(args, options), {
        dryRun: dryRun === true,
        retry,
      });
    },
    /**
     * DG-227: creates a story (kind `story`) from the contract's CreateStory
     * `{ folderId, title, yaml }`. It is a document create in every other
     * respect: `document.create` on the folder, the folder's kind refusals,
     * the budgets, the shared story compiler's validation (an invalid story is
     * `invalid-content` with its diagnostics), the story's reference pins
     * derived exactly as a story save derives them (story-references.mjs), and
     * the `document.create` audit. `dryRun` validates and rolls back.
     * `idempotencyKey` (DG-343) as create's, under the same operation.
     */
    async createStory({
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
      ...args
    }) {
      if (dryRun !== undefined && typeof dryRun !== "boolean")
        throw new StoreError("invalid-input");
      closedInput(args, ["actor", "input", "requestId"]);
      const story = validateRequest("CreateStory", args.input);
      const input = {
        folderId: story.folderId,
        title: story.title,
        kind: "story",
        yaml: story.yaml,
        schemaVersion: assetKind("story").schemaVersion,
        dependencySelections: [],
      };
      const options = { revisionKind: callerKind(revisionKind), story: true };
      const retry = retryFor(
        args.actor,
        CONTENT_CREATE_OPERATION,
        idempotencyKey,
        dryRun,
        {
          entry: "story",
          ...retried(story, idempotencyRequest),
          revisionKind: options.revisionKind ?? null,
        },
      );
      const earlier = await earlierResult(args.actor, retry);
      if (earlier) return earlier;
      return settled(
        args.actor,
        () => prepareCreate({ ...args, input }, options),
        { dryRun: dryRun === true, retry },
      );
    },
    /**
     * DG-557: a document made from a template by its ID (`CreateFromTemplate`: `{ folderId,
     * title, publicationId?, design? }`), POST /api/v1/documents/{id}/new-document. It is a
     * document create in every other respect. A chart belongs to one document, so the charts the
     * template owns and places are copied into the new document in the same transaction, and its
     * text names the copies. `value.templatePublicationId` is the publication it was made from.
     *
     * `kind` (hosted MCP only) refuses a template that makes another kind than the tool's own.
     * For the trusted caller that shows its text (the hosted MCP), a create made now also answers
     * `made`: `filled`, the template's text named, and `text`, that text as it is stored. No route
     * answers it, and the repeat of a key has none.
     */
    async createFromTemplate({
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
      ...args
    }) {
      if (dryRun !== undefined && typeof dryRun !== "boolean")
        throw new StoreError("invalid-input");
      closedInput(args, [
        "actor",
        "templateDocumentId",
        "input",
        "requestId",
        "kind",
      ]);
      requireUuid(args.templateDocumentId);
      const input = validateRequest("CreateFromTemplate", args.input),
        options = { revisionKind: callerKind(revisionKind) };
      const retry = retryFor(
        args.actor,
        CONTENT_CREATE_OPERATION,
        idempotencyKey,
        dryRun,
        {
          entry: "from-template",
          ...retried(
            { templateDocumentId: args.templateDocumentId, ...input },
            idempotencyRequest,
          ),
          revisionKind: options.revisionKind ?? null,
        },
      );
      const earlier = await earlierResult(args.actor, retry);
      if (earlier) return earlier;
      let last;
      const result = await settled(
        args.actor,
        async () => {
          const handle = await prepareFromTemplate({ ...args, input }, options);
          last = prepared.get(handle);
          return handle;
        },
        { dryRun: dryRun === true, retry },
      );
      return dryRun === true || result.value.id === last.documentId
        ? {
            ...result,
            made: { filled: last.template.filled, text: last.input.yaml },
          }
        : result;
    },
    // `idempotencyKey` (DG-343): optional; see retryFor. The same key with the same request
    // replays the first save's revision, read again as the caller.
    async save({
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
      ...args
    }) {
      if (dryRun !== undefined && typeof dryRun !== "boolean")
        throw new StoreError("invalid-input");
      closedInput(args, [
        "actor",
        "documentId",
        "input",
        "ifMatch",
        "requestId",
      ]);
      const options = {
        revisionKind: callerKind(revisionKind),
        headingIds: true,
      };
      const retry = retryFor(
        args.actor,
        CONTENT_SAVE_OPERATION,
        idempotencyKey,
        dryRun,
        {
          documentId: args.documentId,
          ...retried(args.input, idempotencyRequest),
          revisionKind: options.revisionKind ?? null,
        },
      );
      const earlier = await earlierResult(args.actor, retry);
      if (earlier) return earlier;
      return settled(args.actor, () => prepareSave(args, options), {
        dryRun: dryRun === true,
        retry,
      });
    },
    /**
     * DG-145: creates an Image asset; see prepareCreateImage. Internal: no
     * route calls it, and its caller must already have checked that the
     * actor may use the image object `assetId`. Returns `{ value, etag }`
     * as create does (value: the contract's Document).
     */
    async createImage(args) {
      closedInput(args, [
        "actor",
        "folderId",
        "title",
        "descriptor",
        "assetId",
        "requestId",
      ]);
      return settled(args.actor, () => prepareCreateImage(args));
    },
    /**
     * DG-222-C: whether the actor may create a document in a folder (read only); see
     * authorizeCreate.
     */
    async authorizeCreate(args) {
      closedInput(args, ["actor", "folderId"]);
      return authorizeCreate(args);
    },
    /**
     * DG-222-C: creates a brand template from an imported draft manifest; see
     * prepareCreateTemplate. Returns `{ value, etag }` as create does. `revisionKind`
     * (DG-335 E3) is set by trusted server callers only (the hosted MCP passes "mcp"); no
     * route forwards it.
     */
    async createTemplate(args) {
      closedInput(args, [
        "actor",
        "folderId",
        "title",
        "manifest",
        "requestId",
        "revisionKind",
      ]);
      return settled(args.actor, () => prepareCreateTemplate(args));
    },
    /**
     * DG-323: creates a theme or a document design (`kind`) from the release's shipped
     * manifest, for the release seed alone (starter-seed.mjs `seedStarterDesigns`; no route);
     * DG-547: or a theme package, for the package backfill (design-package-backfill.mjs):
     * the create the ordinary one refuses for these kinds, with the same folder, policy,
     * validation and audit rules as createTemplate. Returns `{ value, etag }`.
     */
    async createDesign(args) {
      closedInput(args, [
        "actor",
        "folderId",
        "kind",
        "title",
        "manifest",
        "requestId",
      ]);
      if (!["theme", "document-design", "design-package"].includes(args.kind))
        throw new StoreError("invalid-input");
      return settled(args.actor, () => prepareCreateTemplate(args));
    },
    /**
     * DG-260: the two halves of a new project's file; see
     * prepareProjectFile and placeProjectFile. Internal: createProject
     * (project-services.mjs) alone calls them.
     */
    async prepareProjectFile(args) {
      closedInput(args, [
        "actor",
        "parentFolderId",
        "title",
        "text",
        "requestId",
        "revisionKind",
        "kind",
      ]);
      return prepareProjectFile(args);
    },
    placeProjectFile(tx, args) {
      closedInput(args, ["actor", "handle", "folderId"]);
      return placeProjectFile(tx, args);
    },
    copy,
    copyWhiteboard(args) {
      closedInput(args, ["actor", "documentId", "input", "requestId"]);
      return copyWhiteboard(args);
    },
    rename,
    async linkComponent(args) {
      closedInput(args, ["actor", "input", "ifMatch", "requestId"]);
      validateRequest("ComponentMutation", args.input);
      const { actor } = args,
        input = structuredClone(args.input),
        ref = normalizeDiagramReference(input.reference),
        selection = input.dependencySelections.find(
          (s) =>
            s.kind === "diagram" &&
            normalizeDiagramReference(s.reference) === ref,
        );
      if (
        !selection ||
        canonicalMetadata(selection.source) !== canonicalMetadata(input.source)
      )
        throw new StoreError("invalid-input");
      const initial = await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          h = await head(tx, actor, state, input.documentId),
          selected = await sources.selected(
            tx,
            actor,
            state,
            input.source,
            "diagram",
          );
        if (selected.d.kind !== "component")
          throw new StoreError("invalid-input");
        preconditions.requireIfMatch({
          ifMatch: args.ifMatch,
          tenantId: c.settings.tenantId,
          kind: "document",
          id: input.documentId,
          lockedVersion: h.d.version,
        });
        if (h.d.headRevisionId !== input.expectedRevisionId)
          throw new StoreError("conflict");
        return h;
      });
      const yaml = editComponentLink(initial.r.yaml, ref);
      return settled(actor, () =>
        prepareSave(
          {
            ...args,
            documentId: input.documentId,
            input: {
              expectedRevisionId: input.expectedRevisionId,
              yaml,
              schemaVersion: initial.r.schemaVersion,
              summary: "",
              dependencySelections: input.dependencySelections,
            },
          },
          { action: "component.write", component: true },
        ),
      );
    },
    preparedCommands: Object.freeze({
      prepareCreate,
      prepareCreateImage,
      prepareCreateTemplate,
      prepareSave,
      execute,
      /**
       * DG-572: adds to `captured` what a create of this text would find beside its references
       * (pictures it names, the size of what it shows), so that an import plans as a create
       * decides. `embeds` false leaves out the part that reads the pinned documents, which are
       * not stored yet when the same import makes them.
       */
      createDiagnostics: (tx, { actor, state, captured, kind, text, embeds }) =>
        withBudgets(tx, actor, state, captured, null, kind, text, { embeds }),
      requiresPolicyMutation(handle) {
        const p = prepared.get(handle);
        if (!p) throw new StoreError("invalid-input");
        // A catalog entry's registration needs the exclusive lock here too (DG-275 changed only
        // run()'s own transaction to the registry mode).
        return p.policyMutation || p.registry === true;
      },
    }),
    // DG-551: what the bundle import (design-bundle-services.mjs) opens and fills a theme
    // package draft with, inside one write transaction of its own; no route reaches it.
    designDrafts: Object.freeze({
      authorized,
      personalRoot: async (args) =>
        (await ensurePersonalRoot(c, args)).value.id,
      draftablePackage,
      designSectionsAllowed,
      designNameFree,
      mayDraftIn,
      openDraftAnswer,
      prepareCopy,
      saveDraftText,
    }),
    // Trusted history adapter retains immutable pins; HTTP never receives this entrypoint.
    async restoreRevision({
      actor,
      documentId,
      input: request,
      ifMatch,
      requestId,
    }) {
      const input = structuredClone(validateRequest("RestoreRequest", request));
      const { r, kind } = await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          f = await authorized(tx, actor, state, "history.restore", {
            kind: "document",
            id: documentId,
            revisionId: input.revisionId,
          });
        return {
          r: f.revisions[input.revisionId],
          kind: f.documents[documentId].kind,
        };
      });
      // DG-557: in a document whose old charts were converted, the restored text's are
      // converted too, before anyone reads it. Not possible, the restored text stays as it was.
      const after = (rows, last) => async (tx, saved) => {
        let converted;
        try {
          converted = await tx.attempt(() =>
            chartConversion.convertRestored(tx, {
              documentId,
              kind,
              text: r.yaml,
              requestId,
              rows,
            }),
          );
        } catch (error) {
          if (!leavesRestoredText(error, last)) throw error;
        }
        if (converted?.status !== "converted") return;
        const state = await c.authenticate(tx, actor),
          { d, r: head } = await prove(tx, actor, state, {
            id: documentId,
            headRevisionId: converted.revisionId,
          });
        saved.value = await savedRevision(tx, d, head);
        saved.etag = tags.aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: documentId,
          version: String(d.version),
        });
      };
      return settledRows(async (last) => {
        const handle = await prepareSave(
          {
            actor,
            documentId,
            input: {
              expectedRevisionId: input.expectedRevisionId,
              yaml: r.yaml,
              schemaVersion: r.schemaVersion,
              summary: input.summary,
            },
            ifMatch,
            requestId,
          },
          { action: "history.restore", restoreId: r.id },
        );
        return run(
          actor,
          handle,
          mayHoldOldChart(kind, r.yaml)
            ? {
                after: after(prepared.get(handle).initial.conversionRows, last),
              }
            : {},
        );
      });
    },
  };
  return services;
}
