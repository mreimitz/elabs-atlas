/**
 * Projects (DG-260, RS-23 contract §4): the list, the resolved project, the
 * create and the key-by-key edit of a project file, and the routes' and MCP
 * tools' one service. Every read and write is authorized here, per item, for
 * the caller; nothing is filtered by the client.
 *
 * - A project is read as GET /api/v1/documents/{id} reads a document: its
 *   head when the caller may author it (`document.read` and the authoring
 *   rule), else its current publication when the caller may read it
 *   (`publication.read`); anything else is `not-found`.
 * - The list shows a project through its current publication when the
 *   caller may read it, else through its head when the caller may author it;
 *   the text it matches `q` against is the one it shows.
 * - DG-262 adds the people flows (contract §4): *Add person*
 *   (`setProjectContributors`), the owner hand-over (`setProjectOwner`),
 *   applications to contribute (`applyToProject`, `listApplications`,
 *   `decideApplication`), follows (`followProject`, `unfollowProject`) and
 *   *Add release* (`addProjectRelease`, MCP only). A project's members (its
 *   owner and contributors) follow it implicitly: `followerCount` is the
 *   union of its members and its explicit followers. These flows write the
 *   project file's head only; readers of its publication see the change at
 *   its next publication (a stage move or an approved proposal).
 * - DG-256 adds products: a project's `products` resolve to the products the
 *   caller may read (name, icon and catalog entry from the product file); an
 *   unreadable one is left out. A card's `products` stay `[]`.
 * - DG-261 adds the stage move (`setProjectStage`, the board's drag): one
 *   revision, published in the same transaction when the project is a
 *   published Public project, then a `project-stage` note to its members.
 */
import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import {
  createServiceContext,
  validateRequest,
  commandAudit,
  requireDecision,
} from "./service-context.mjs";
import {
  closedInput,
  createAdministratorAuthority,
  requireUuid,
} from "./facts.mjs";
import * as tags from "./preconditions.mjs";
import {
  authorizeFolderManager,
  authorizePublicationApprover,
  effectiveDocumentAccess,
  effectiveFolderAccess,
  draftAccess,
} from "./policy.mjs";
import { readChecks } from "./used-in-services.mjs";
import { FOLDER_TAGS_AUDIT_ACTION, writeFolderTags } from "./tag-services.mjs";
import {
  normalizeTagList,
  profileTags as yamlTags,
  tagKey,
} from "./tag-text.mjs";
import { catalogIconReference, wsDocumentId } from "./profile-checks.mjs";
import { grantOwner, revokeOwner } from "./profile-save.mjs";
import {
  profileOf,
  projectAudience,
  projectMembers,
} from "./project-release.mjs";
import { prepareMarkdownForSave } from "./document-heading-ids.mjs";
import { inspectImageDescriptor } from "./image-descriptor.mjs";
import { areaSlotsOf } from "./catalog-documents.mjs";
import { PERSONAL_ROOT_MARK } from "./asset-kinds.mjs";
import { freeProjectSlug } from "./profile-placement.mjs";
import {
  inspectProfileDescriptor,
  profileTable,
} from "./profile-descriptor.mjs";
import {
  PRODUCT_LIST_INCLUDES,
  PRODUCT_LIST_INCLUDE_MAX,
  attributeProblems,
} from "./product-attributes.mjs";
import {
  newProductText,
  productAttributesText,
  productCatalogText,
  productDefaultText,
  productFromCatalogText,
  productListText,
  productIconCatalogText,
  productPeopleText,
} from "./product-text.mjs";
import {
  catalogBindingOf,
  catalogEntryExists,
  freeCatalogBinding,
  shippedIconLookup,
} from "./product-catalog.mjs";
import {
  addReleaseText,
  contributorsProjectText,
  firstRelease,
  newProjectText,
  ownerProjectText,
  patchProjectText,
  stageProjectText,
} from "./project-text.mjs";

export { firstRelease, projectMembers };
import { createReviewPreparation } from "./review-preparation.mjs";
import { createContentCompatibility } from "./content-compatibility.mjs";
import { createCatalogCompatibility } from "./catalog-compatibility.mjs";
import {
  projectAuthoringDocument,
  projectPublishedDocumentItem,
  validateManagedModel,
} from "./projections.mjs";
import { ROLE_MAP_FOLDERS, publishedItem } from "./read-services.mjs";
import { documentFields } from "./item-fields.mjs";
// GitHub #18: sub-products the owner did not order follow the tree's natural name order.
import { naturalCompare } from "./natural-order.mjs";
import {
  yamlLimitError,
  yamlProblemDiagnostics,
  yamlWriteProblem,
} from "./safe-yaml.mjs";
import { READ_BUDGET_COUNTERS } from "./repositories/read-models.mjs";

/** At most this many project files are examined for one list page. */
export const PROJECT_PAGE_CANDIDATES = 200;
const BATCH = 100;
/** At most this many query words (the content engine's matcher's bound). */
const MAX_QUERY_WORDS = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCOPES = Object.freeze(["all", "mine", "contributing", "following"]);
// DG-337: the most document IDs one set read (`documents.prefetchRecords`)
// takes; a longer list is read in parts.
const SET_IDS = 1000;

const budgetStop = (e) =>
  e?.name === "StoreError" &&
  ["read-budget-exceeded", "capacity-exceeded"].includes(e.code);

/** The internal list position: the last card's activity time and id. */
function encodePosition(row) {
  return { a: row.cursorAt, i: row.documentId };
}
function decodePosition(position) {
  if (position === null || position === undefined) return null;
  if (
    !position ||
    typeof position !== "object" ||
    Array.isArray(position) ||
    Object.keys(position).sort().join() !== "a,i" ||
    typeof position.a !== "string" ||
    position.a.length > 64
  )
    throw new StoreError("invalid-input");
  return { at: position.a, id: requireUuid(position.i) };
}

const str = (v) => (typeof v === "string" ? v : null);
/** The revision summary of a stage move: "Moved to Building". */
export const stageSummary = (stage) =>
  `Moved to ${stage.charAt(0).toUpperCase()}${stage.slice(1)}`;
/** The contributors of the project `profile` as written: `{ subject, since }`. */
function contributorsOf(profile) {
  return Array.isArray(profile?.contributors)
    ? profile.contributors.filter(
        (p) => typeof p?.subject === "string" && typeof p?.since === "string",
      )
    : [];
}
/** Today's date (UTC) at `now`, `YYYY-MM-DD`. */
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

/**
 * DG-443: refuses a stored product or project text past a YAML write bound (safe-yaml.mjs
 * `yamlWriteProblem`, `YAML_WRITE_LIMITS`, the bounds their save holds) as `invalid-content`
 * (HTTP 422) carrying the bound's diagnostics (`yamlLimitError`), the refusal that save gives,
 * before any reader parses it or anything is written. A text stored before DG-64 may be past one.
 */
function requireStoredBounds(text) {
  const found = typeof text === "string" ? yamlWriteProblem(text) : null;
  if (found !== null) throw yamlLimitError(yamlProblemDiagnostics(found));
}
/** The revision kinds a project write accepts (DG-212). */
const REVISION_KINDS = [undefined, "edit", "mcp"];
/** The decisions on an application and the status each leaves. */
const DECIDED = Object.freeze({
  approve: "approved",
  decline: "declined",
  withdraw: "withdrawn",
});
/** How often an approval re-reads the project after a concurrent save. */
export const APPROVE_ATTEMPTS = 3;
const ids = (list) =>
  Array.isArray(list) ? list.map(wsDocumentId).filter(Boolean) : [];
/**
 * DG-337: the project page's texts before its decision (`pageReads`): `$1`
 * the project, `$2` the read budget's raw bytes. Both texts come only when
 * together they fit `$2`, else neither, so no request loads more than one
 * raw-bytes budget of text it has not been allowed to read yet.
 */
export const PAGE_TEXTS_SQL =
  "SELECT CASE WHEN z.fits THEN h.source_bytes END AS head_bytes,CASE WHEN z.fits THEN r.source_bytes END AS publication_bytes FROM documents d LEFT JOIN revisions h ON h.id=d.head_revision_id LEFT JOIN publications p ON p.id=d.publication_id LEFT JOIN revisions r ON r.id=p.revision_id CROSS JOIN LATERAL (SELECT COALESCE(octet_length(h.source_bytes),0)::bigint+COALESCE(octet_length(r.source_bytes),0)::bigint<=$2::bigint AS fits) z WHERE d.id=$1 AND d.deleted_at IS NULL AND d.kind='project'";
// The most products the project page resolves.
const PAGE_PRODUCTS = 32;

/**
 * DG-337: every document the project page shows from `profile` (its image,
 * about page, releases, gallery, its first PAGE_PRODUCTS products and its
 * related pages), each once, in the order the page first names them.
 */
export function projectReferences(profile) {
  return [
    ...new Set(
      [
        wsDocumentId(profile?.image),
        wsDocumentId(profile?.about),
        wsDocumentId(profile?.releases),
        ...ids(profile?.gallery),
        ...ids(profile?.products).slice(0, PAGE_PRODUCTS),
        ...ids(profile?.related),
      ].filter(Boolean),
    ),
  ];
}

/**
 * DG-337: what one batch of list candidates may read: `{ documentIds,
 * releases }`, every project document and the releases document either of
 * its texts names (which text a caller reads is decided per card), each
 * once. `profileFor` parses a text.
 */
export function listReferences(rows, profileFor) {
  const releases = new Set();
  for (const row of rows)
    for (const text of [row.publicationText, row.headText]) {
      if (typeof text !== "string") continue;
      let profile;
      try {
        profile = profileFor(text);
      } catch {
        // The card that reads this text fails on its own, as before.
        continue;
      }
      const id = wsDocumentId(profile?.releases);
      if (id) releases.add(id);
    }
  return {
    documentIds: [...new Set([...rows.map((r) => r.documentId), ...releases])],
    releases: [...releases],
  };
}

/** A descriptor path (`attributes.key[0]`) as a JSON Pointer (`/attributes/key/0`). */
const pointerOf = (path) =>
  "/" +
  String(path)
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter(Boolean)
    .map((part) => part.replaceAll("~", "~0").replaceAll("/", "~1"))
    .join("/");

/**
 * DG-314: a write's refused values, as `invalid-content` (422
 * `validation-failed`) carrying `diagnostics` `{code, severity, path,
 * message}` with `path` a JSON Pointer; the MCP tools show them.
 */
function contentProblems(problems) {
  return Object.assign(new StoreError("invalid-content"), {
    diagnostics: problems.map(({ code, path, message }) => ({
      code,
      severity: "error",
      path,
      message,
    })),
  });
}

/**
 * DG-314: refuses `next` (a product file's text after a key edit) when the
 * file's own check finds a problem in it that `previous` did not have, at
 * the whole file (its size) or under one of `keys`; so an edit never makes
 * a valid key invalid, and a problem written elsewhere through Source does
 * not block it.
 */
function refuseNewProblems(previous, next, keys) {
  const seen = new Set(
    inspectProfileDescriptor("product", previous).diagnostics.map((d) =>
      JSON.stringify([d.code, d.path, d.message]),
    ),
  );
  const fresh = inspectProfileDescriptor("product", next).diagnostics.filter(
    (d) =>
      !seen.has(JSON.stringify([d.code, d.path, d.message])) &&
      (d.path === "" ||
        keys.some(
          (key) =>
            d.path === key ||
            d.path.startsWith(`${key}.`) ||
            d.path.startsWith(`${key}[`),
        )),
  );
  if (fresh.length)
    throw contentProblems(
      fresh.map((d) => ({ ...d, path: pointerOf(d.path) })),
    );
}

/** The product file's `catalog` rule (profile-kinds.mjs): pattern, max, refused. */
const PRODUCT_CATALOG = profileTable("product").keys.find(
  (spec) => spec.key === "catalog",
);

/** DG-314: the problem of a `catalog` reference's form, or null. */
function catalogFormProblem(reference) {
  if (reference.startsWith("catalog/lucide/"))
    return {
      code: "bad-ref",
      path: "/catalog",
      message:
        "A product never binds a catalog/lucide/ entry: name a vendor entry.",
    };
  return reference.length <= PRODUCT_CATALOG.max &&
    new RegExp(PRODUCT_CATALOG.pattern).test(reference) &&
    !PRODUCT_CATALOG.refused.some((prefix) => reference.startsWith(prefix))
    ? null
    : {
        code: "bad-ref",
        path: "/catalog",
        message: "A catalog entry reference is catalog/<pack>/<entry>.",
      };
}

export function createProjectServices(config) {
  const {
    content,
    folders,
    loadEngine,
    administratorEvidence,
    pageCandidates = PROJECT_PAGE_CANDIDATES,
    // DG-261: the stage move publishes through the review services' core
    // and notifies through the DG-210 notifier; without the review services
    // a move that must publish is `unavailable`, without a notifier it
    // notifies no one.
    reviewServices = null,
    notifier = null,
    ...serviceConfig
  } = config;
  if (
    typeof content?.prepareProjectFile !== "function" ||
    typeof content?.placeProjectFile !== "function" ||
    typeof content?.save !== "function" ||
    typeof content?.preparedCommands?.prepareSave !== "function" ||
    typeof folders?.createProjectFolder !== "function"
  )
    throw new Error("Projects need the content and folder services.");
  if (!Number.isSafeInteger(pageCandidates) || pageCandidates < 1)
    throw new Error("Invalid project page bound.");
  const c =
    config.context ??
    createServiceContext({ ...serviceConfig, administratorEvidence });
  const tenantId = c.settings.tenantId;
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: administratorEvidence,
  });
  const checks = readChecks(c);
  // DG-319: whether the project tag adoption has finished, once per transaction.
  const adoptedByTx = new WeakMap();
  // The publish of a stage move checks the proposal against the engine's
  // compatibility profile, read through the same engine as the project's
  // other content (a caller may pass its own compatibility).
  const preparation = createReviewPreparation({
    contentCompatibility:
      serviceConfig.contentCompatibility ??
      createContentCompatibility({ loadEngine }),
    catalogCompatibility:
      serviceConfig.catalogCompatibility ??
      createCatalogCompatibility({ loadEngine }),
  });
  const etagOf = (d) =>
    tags.aggregateEtag({
      tenantId,
      kind: "document",
      id: d.id,
      version: String(d.version),
    });
  // DG-314: whether the release draws a catalog entry's icon (an entry
  // without a file), as the save decides (product-catalog.mjs).
  const shippedIcon = shippedIconLookup(loadEngine);

  /**
   * DG-337: every folder of the tenant with its owners, grants and owners'
   * people in one set statement (`folders.prefetchTree`), entered into
   * this read transaction's shared reads, so each facts load of the request
   * answers its folder rows, members and walks from memory (still charged
   * to its own budget; the policy decides every folder from the same facts).
   * Nothing past ROLE_MAP_FOLDERS folders or without shared read models.
   */
  async function prefetchTree(tx, state) {
    const reads = tx.readModels?.withMetadataBudget?.({
      maxBytes: String(state.readBudget.metadataBytes),
      repeatable: true,
      shared: true,
    });
    if (typeof reads?.folders?.prefetchTree !== "function") return;
    await reads.folders.prefetchTree({
      tenantId,
      maxFolders: ROLE_MAP_FOLDERS,
    });
  }

  /**
   * DG-337: this read transaction's shared reads when they offer the
   * documents set read (`documents.prefetchRecords`), else null. The project
   * list and the project page read the documents they reference in a few
   * set statements before deciding each one on its own; without the set
   * read (read models that lack it) each is read on its own, as before DG-337
   * (the differential suite compares the two).
   */
  function documentSetReads(tx, state) {
    const reads = tx.readModels?.withMetadataBudget?.({
      maxBytes: String(state.readBudget.metadataBytes),
      repeatable: true,
      shared: true,
    });
    return typeof reads?.documents?.prefetchRecords === "function"
      ? reads
      : null;
  }

  /**
   * DG-337: the facts rows of `documentIds` (each document, its head
   * revision with its pinned closure, its current publication) in a few set
   * statements, entered into this read transaction's shared reads: every
   * facts load after it answers from them, charged and refused exactly as
   * its own reads would be, and the policy still decides each document on
   * its own. Nothing without the set read (`reads`, the batch's one
   * `documentSetReads`).
   */
  async function prefetchRecords(state, reads, documentIds) {
    if (!documentIds.length || !reads) return;
    for (let i = 0; i < documentIds.length; i += SET_IDS)
      await reads.documents.prefetchRecords({
        tenantId,
        ids: documentIds.slice(i, i + SET_IDS),
        budget: Object.fromEntries(
          READ_BUDGET_COUNTERS.map((k) => [k, String(state.readBudget[k])]),
        ),
      });
  }

  /**
   * DG-337: `id -> { kind, head_revision_id, publication_id }` of the live
   * documents among `documentIds`: those the facts prefetch read
   * (`prefetchRecords`) from its rows, the rest in one statement per
   * SET_IDS; null without the set read (`reads`, the batch's one
   * `documentSetReads`), where `documentRow` reads each on its own.
   */
  async function documentRows(tx, reads, documentIds) {
    if (!reads) return null;
    const held = reads.documents.prefetchedRows?.(documentIds) ?? {
      rows: new Map(),
      unanswered: documentIds,
    };
    const out = held.rows;
    const rest = held.unanswered;
    for (let i = 0; i < rest.length; i += SET_IDS) {
      const { rows } = await tx.query(
        "SELECT id,kind,head_revision_id,publication_id FROM documents WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL",
        [rest.slice(i, i + SET_IDS)],
      );
      for (const r of rows) out.set(r.id, r);
    }
    return out;
  }
  /** The live row of `documentId` from `rows` (`documentRows`), or read on its own. */
  async function documentRow(tx, documentId, rows) {
    if (rows) return rows.get(documentId);
    const { rows: found } = await tx.query(
      "SELECT kind,head_revision_id,publication_id FROM documents WHERE id=$1 AND deleted_at IS NULL",
      [documentId],
    );
    return found[0];
  }

  /** The caller's folder access to `folderId` from metadata, or null. */
  async function folderAccess(tx, actor, state, folderId) {
    const facts = await checks.factsOrNull(tx, actor, state, "folder.read", {
      kind: "folder",
      id: folderId,
    });
    if (!facts) return null;
    const access = effectiveFolderAccess({
      facts,
      actor,
      now: state.now,
      folderId,
    });
    return checks.allows(access) ? { facts, access } : null;
  }

  /**
   * The head facts of `documentId` when the caller may author it (the
   * authoring rule of GET /documents/{id}), else null.
   */
  async function authoredHead(tx, actor, state, documentId, headRevisionId) {
    const resource = {
        kind: "document",
        id: documentId,
        revisionId: headRevisionId,
      },
      facts = await checks.factsOrNull(
        tx,
        actor,
        state,
        "document.read",
        resource,
      ),
      d = facts?.documents?.[documentId];
    if (
      !d ||
      d.deletedAt != null ||
      d.headRevisionId !== headRevisionId ||
      !checks.decide(facts, actor, state, "document.read", resource) ||
      !checks.authors(facts, actor, state, d)
    )
      return null;
    const access = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId: d.id,
    });
    return {
      facts,
      d,
      r: facts.revisions?.[headRevisionId] ?? null,
      reader: draftAccess(access, d, actor.id) !== "author",
    };
  }

  /** The current publication `id` of `documentId` with its revision, or null. */
  async function readablePublication(tx, actor, state, documentId, id) {
    const resource = { kind: "publication", id },
      facts = await checks.factsOrNull(
        tx,
        actor,
        state,
        "publication.read",
        resource,
      );
    if (
      !facts ||
      !checks.decide(facts, actor, state, "publication.read", resource)
    )
      return null;
    const p = facts.publications[id];
    if (p?.documentId !== documentId) return null;
    return { facts, p, r: facts.revisions?.[p.revisionId] ?? null };
  }

  /**
   * One referenced document as `ProductAsset` (RS-22 §6): `published` when
   * the caller may read its current publication, `draft` when they may
   * author its head and it has none, else `restricted` (kind and title
   * null). With `picture`, the Image asset's title, caption, alt and credit too.
   * DG-338 (pages in one hop): a `draft` names its head revision
   * (`headRevisionId`, the one the authoring check just decided on), so the
   * page reads that revision or its snapshot in one request; a `published`
   * one is read through its `publicationId`. Both come from the row the
   * check already read: no statement is added.
   */
  async function asset(tx, actor, state, documentId, picture, rows = null) {
    const { value, text } = await readAsset(tx, actor, state, documentId, rows);
    if (!picture) return value;
    const image =
      value.status !== "restricted" && value.kind === "image" && text !== null
        ? inspectImageDescriptor(text).fields
        : null;
    return {
      ...value,
      title: str(image?.title) ?? value.title,
      caption: str(image?.caption),
      alt: str(image?.alt),
      // DG-314: the credit the full-size viewer shows.
      credit: str(image?.credit),
    };
  }

  /**
   * `{ value, text }`: `asset`'s value and the text it was read from (null
   * when restricted). `rows`: the page's `documentRows`, or null.
   */
  async function readAsset(tx, actor, state, documentId, rows = null) {
    const row = await documentRow(tx, documentId, rows);
    const restricted = {
      documentId,
      kind: null,
      title: null,
      status: "restricted",
      publicationId: null,
      headRevisionId: null,
    };
    if (!row) return { value: restricted, text: null };
    const pub = row.publication_id
      ? await readablePublication(
          tx,
          actor,
          state,
          documentId,
          row.publication_id,
        )
      : null;
    const head = pub
      ? null
      : await authoredHead(tx, actor, state, documentId, row.head_revision_id);
    let value = restricted,
      text = null;
    if (pub) {
      value = {
        documentId,
        kind: row.kind,
        title: displayTitle(pub.p),
        status: "published",
        publicationId: pub.p.id,
        headRevisionId: null,
      };
      text = pub.r?.yaml ?? null;
    } else if (head) {
      value = {
        documentId,
        kind: row.kind,
        title: head.d.title,
        status: "draft",
        publicationId: null,
        headRevisionId: head.d.headRevisionId,
      };
      text = head.r?.yaml ?? null;
    }
    return { value, text };
  }

  /**
   * `ProjectProduct` of a product the caller may read (its published text, or
   * the head they author), else null: an unreadable id or another kind is
   * left out, so a reader learns no name they could not open.
   */
  async function projectProduct(tx, actor, state, documentId, rows = null) {
    const { value, text } = await readAsset(tx, actor, state, documentId, rows);
    if (value.kind !== "product" || text === null) return null;
    const profile = productOf(text);
    const name = str(profile.name) || value.title;
    return name
      ? {
          documentId,
          name,
          iconDocumentId: wsDocumentId(profile.defaults?.icon),
          catalog: str(profile.catalog),
        }
      : null;
  }

  /**
   * DG-338 (pages in one hop, contract 1.7.0): `items` (product chips or
   * product nodes) each with `icon`, its own icon document (`iconDocumentId`)
   * as `ProductAsset`, decided as every asset of the page is (`asset`): the
   * version the caller sees (`publicationId` or a draft's `headRevisionId`),
   * or `restricted` with kind and title null when they may not read it; null
   * without an icon document. The page then reads each icon in one request
   * instead of first asking its document. The icons' rows come in one set
   * read (`prefetchRecords`, `documentRows`), so the cost is fixed per page,
   * not per icon, and nothing is read when no item names an icon document;
   * without the set read each is read on its own (`documentRow`). `known`:
   * the rows of a set read the page already made that holds every icon
   * (`productPageReads`), or null without the set read; then nothing more
   * is read before the decisions.
   */
  async function withIcons(tx, actor, state, items, known = undefined) {
    const wanted = [
      ...new Set(items.map((item) => item.iconDocumentId).filter(Boolean)),
    ];
    let rows = known ?? null;
    if (known === undefined && wanted.length) {
      const reads = documentSetReads(tx, state);
      await prefetchRecords(state, reads, wanted);
      rows = await documentRows(tx, reads, wanted);
    }
    const out = [];
    for (const item of items)
      out.push({
        ...item,
        icon: item.iconDocumentId
          ? await asset(tx, actor, state, item.iconDocumentId, false, rows)
          : null,
      });
    return out;
  }

  /** Display names of `subjectIds` (any subject; unknown ones absent). */
  async function people(tx, subjectIds) {
    const wanted = [...new Set(subjectIds.filter((id) => UUID.test(id)))];
    return namesOf(wanted.length ? await tx.comments.people(wanted) : []);
  }
  /** `people`'s Map of the rows with a display name. */
  function namesOf(rows) {
    return new Map(
      rows
        .filter((r) => typeof r.displayName === "string" && r.displayName)
        .map((r) => [r.id, { id: r.id, displayName: r.displayName }]),
    );
  }

  /**
   * `people(subjectIds)` and `tx.projects.followersOf(documentIds)`, in one
   * statement where the repository reads both (DG-337).
   */
  async function namesAndFollowers(tx, subjectIds, documentIds) {
    if (typeof tx.projects.followersAndPeople !== "function")
      return {
        names: await people(tx, subjectIds),
        followers: await tx.projects.followersOf(documentIds),
      };
    const wanted = [...new Set(subjectIds.filter((id) => UUID.test(id)))];
    const { followers, people: rows } = await tx.projects.followersAndPeople(
      documentIds,
      wanted,
    );
    return { names: namesOf(rows), followers };
  }
  /** Whether the caller may move the project's stage (owner or co-owner). */
  function setsStage(actor, state, profile, folderFacts, folderId) {
    if (profile.owner?.subject === actor.id) return true;
    return (
      folderFacts !== null &&
      authorizeFolderManager({
        actor,
        folderId,
        facts: folderFacts,
        now: state.now,
      }).allowed === true
    );
  }

  /** The first release of a releases document the caller may read, or null. */
  async function lastRelease(tx, actor, state, documentId, rows = null) {
    if (!documentId) return null;
    const id = (await documentRow(tx, documentId, rows))?.publication_id;
    if (!id) return null;
    const pub = await readablePublication(tx, actor, state, documentId, id);
    return firstRelease(pub?.r?.yaml ?? null);
  }

  /**
   * One list card, or undefined when the caller may read the project
   * neither through its current publication nor as an author of its head.
   */
  /**
   * DG-319: a project's tags are its folder's tags (one tag concept). Until
   * the startup adoption (tag-adoption.mjs) has copied every project file's
   * YAML `tags` onto its folder, a folder without tags still shows the
   * file's own (the valid ones, normalised), so nothing disappears on the
   * first start of this release.
   */
  async function projectTags(
    tx,
    folderId,
    profile,
    folderTags = null,
    adopted = undefined,
  ) {
    if (!tx.tags) return yamlTags(profile);
    const stored = (folderTags ?? (await tx.tags.folderTags([folderId])))[
      folderId
    ];
    if (stored.length) return stored;
    // DG-337: a list's candidates statement read the adoption state too.
    if (!adoptedByTx.has(tx))
      adoptedByTx.set(tx, adopted ?? tx.tags.adoptionDone());
    return (await adoptedByTx.get(tx)) ? [] : yamlTags(profile);
  }
  /**
   * DG-337: the set reads of one batch of list candidates, before any card
   * is decided: every project document and every releases document either
   * of its texts names (`listReferences`) into the facts prefetch, and the
   * releases' rows (from the prefetch, the rest in one statement). The
   * folders' tags and the tag adoption state come with the candidates
   * (`projects.candidates`). Null without the set read
   * (`documentSetReads`; each card then reads its own, as before).
   */
  async function listReads(tx, state, rows) {
    // One metadata budget for the batch's set reads (DG-337 T review).
    const reads = documentSetReads(tx, state);
    if (!reads) return null;
    const profiles = new Map();
    const profileFor = (text) => {
      if (!profiles.has(text)) profiles.set(text, profileOf(text));
      return profiles.get(text);
    };
    const { documentIds, releases } = listReferences(rows, profileFor);
    await prefetchRecords(state, reads, documentIds);
    return {
      profileFor,
      releaseRows: await documentRows(tx, reads, releases),
      folderTags: Object.fromEntries(
        rows.map((r) => [r.folderId, r.folderTags]),
      ),
      adopted: rows.length > 0 ? rows[0].tagsAdopted : undefined,
    };
  }
  async function card(tx, actor, state, row, sets = null) {
    const place = await folderAccess(tx, actor, state, row.folderId);
    if (!place) return undefined;
    const author =
      draftAccess(
        place.access,
        { visibility: row.visibility, authorId: row.authorId },
        actor.id,
      ) !== null;
    let text = null,
      publicationId = null,
      shownTitle = row.title;
    if (row.publicationId) {
      const pub = await readablePublication(
        tx,
        actor,
        state,
        row.documentId,
        row.publicationId,
      );
      if (pub) {
        text = row.publicationText;
        publicationId = row.publicationId;
        if (!author) shownTitle = displayTitle(pub.p);
      }
    }
    if (text === null) {
      if (!author) return undefined;
      const head = await authoredHead(
        tx,
        actor,
        state,
        row.documentId,
        row.headRevisionId,
      );
      if (!head) return undefined;
      text = row.headText;
    }
    const profile = sets ? sets.profileFor(text) : profileOf(text);
    const contributors = Array.isArray(profile.contributors)
      ? profile.contributors
      : [];
    return {
      text,
      profile,
      card: {
        folderId: row.folderId,
        documentId: row.documentId,
        name: str(profile.name) ?? shownTitle,
        slug: str(profile.slug),
        type: str(profile.type),
        stage: str(profile.stage),
        summary: str(profile.summary),
        iconDocumentId: wsDocumentId(profile.image),
        coverDocumentId: ids(profile.gallery)[0] ?? null,
        owner: null,
        contributorCount: contributors.length,
        // The members; listProjects adds the explicit followers for the page.
        followerCount: projectMembers(profile).length,
        tags: await projectTags(
          tx,
          row.folderId,
          profile,
          sets?.folderTags,
          sets?.adopted,
        ),
        products: [],
        lastRelease: await lastRelease(
          tx,
          actor,
          state,
          wsDocumentId(profile.releases),
          sets?.releaseRows ?? null,
        ),
        lastActivityAt: row.lastActivityAt,
        draft: row.area === "personal",
        publicationId,
        permissions: {
          setStage: setsStage(actor, state, profile, place.facts, row.folderId),
        },
        // A reader of the publication alone gets no draft version.
        etag: author
          ? etagOf({ id: row.documentId, version: row.version })
          : null,
      },
    };
  }

  /** Whether a card passes the list's filters. */
  function passes(actor, filters, { card: c0, profile }) {
    const contributing = (
      Array.isArray(profile.contributors)
        ? profile.contributors.map((p) => p?.subject)
        : []
    ).filter(Boolean);
    const members = [profile.owner?.subject, ...contributing].filter(Boolean);
    if (filters.scope === "mine") {
      if (!c0.draft && profile.owner?.subject !== actor.id) return false;
    } else if (c0.draft) return false;
    if (filters.scope === "contributing" && !contributing.includes(actor.id))
      return false;
    if (
      filters.scope === "following" &&
      !members.includes(actor.id) &&
      !filters.followed?.has(c0.documentId)
    )
      return false;
    if (filters.type && c0.type !== filters.type) return false;
    if (filters.stage) {
      if (c0.stage !== filters.stage) return false;
    } else if (filters.archived !== true && c0.stage === "archived")
      return false;
    if (
      filters.tag &&
      !c0.tags.some((t) => tagKey(t) === tagKey(filters.tag.trim()))
    )
      return false;
    if (filters.owner && profile.owner?.subject !== filters.owner) return false;
    if (filters.product && !ids(profile.products).includes(filters.product))
      return false;
    return true;
  }

  function displayTitle(p) {
    const metadata = p.displayMetadata;
    return metadata?.status === "recorded" && typeof metadata.title === "string"
      ? metadata.title
      : "Published document";
  }

  /**
   * The project `documentId` as the caller may read it: `{ d, r, facts,
   * view, publicationId, reader, p }`, `view` `head` (the caller may read
   * its drafts, as GET /documents/{id}; `reader` when they may not edit
   * them) or `publication` (only its current publication: `p`); else
   * `not-found`.
   */
  async function readProject(tx, actor, state, documentId, kind = "project") {
    const facts = await checks.factsOrNull(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      }),
      d = facts?.documents?.[documentId];
    if (!d || d.deletedAt != null || d.kind !== kind)
      throw new StoreError("not-found");
    const head = await authoredHead(
      tx,
      actor,
      state,
      documentId,
      d.headRevisionId,
    );
    const pub = d.publicationId
      ? await readablePublication(tx, actor, state, documentId, d.publicationId)
      : null;
    if (head && head.r)
      return {
        d: head.d,
        r: head.r,
        facts: head.facts,
        view: "head",
        publicationId: pub ? d.publicationId : null,
        reader: head.reader,
      };
    if (pub && pub.r)
      return {
        d,
        r: pub.r,
        facts: pub.facts,
        view: "publication",
        publicationId: d.publicationId,
        p: pub.p,
      };
    throw new StoreError("not-found");
  }

  /**
   * Whether the caller may manage the project's people and stage: its owner
   * or a co-owner of its folder (in Public an administrator too).
   */
  async function manages(tx, actor, state, found, profile) {
    const place = await folderAccess(tx, actor, state, found.d.folderId);
    return setsStage(
      actor,
      state,
      profile,
      place?.facts ?? null,
      found.d.folderId,
    );
  }

  /** `Application` DTOs of repository rows, with display names. */
  async function applicationDtos(tx, list) {
    const names = await people(
      tx,
      list.flatMap((a) => [a.applicantId, a.decidedBy ?? ""]),
    );
    // A subject without a display name is shown so, never dropped.
    const who = (id) => names.get(id) ?? { id, displayName: "Unknown person" };
    return list.map((a) =>
      validateManagedModel("Application", {
        id: a.id,
        projectDocumentId: a.projectDocumentId,
        applicant: who(a.applicantId),
        note: a.note,
        createdAt: a.createdAt,
        status: a.status,
        decidedBy: a.decidedBy ? who(a.decidedBy) : null,
        decidedAt: a.decidedAt,
        comment: a.comment,
      }),
    );
  }

  /**
   * `{ following, followerCount }` of the project shown with `profile`:
   * members follow implicitly; the count is members and explicit followers,
   * each once.
   */
  async function followState(tx, actor, documentId, profile) {
    const audience = await projectAudience(tx, documentId, profile);
    return {
      following: audience.includes(actor.id),
      followerCount: audience.length,
    };
  }

  /**
   * DG-337: the set reads of a project page before anything is decided: the
   * project's head and current publication texts (only when together they
   * fit the read budget's raw bytes, PAGE_TEXTS_SQL; never shown, only
   * searched for references),
   * then the project and every document either text references
   * (`projectReferences`) into the facts prefetch, and the references' rows
   * in one statement. `{ references, rows }` (the IDs and their
   * `documentRows`), or undefined without the set read
   * (`documentSetReads`) or when no text could be read (`resolve` then
   * reads what the shown text references on its own, as it does when the
   * shown text names anything else).
   */
  async function pageReads(tx, state, documentId) {
    const reads = documentSetReads(tx, state);
    if (!reads) return undefined;
    const { rows } = await tx.query(PAGE_TEXTS_SQL, [
      documentId,
      String(state.readBudget.rawBytes),
    ]);
    const texts = [rows[0]?.head_bytes, rows[0]?.publication_bytes]
      .filter((b) => b !== null && b !== undefined)
      .map((b) => Buffer.from(b).toString("utf8"));
    if (!texts.length) return undefined;
    const references = new Set();
    for (const text of texts) {
      let profile;
      try {
        profile = profileOf(text);
      } catch {
        // The page that shows this text fails on its own, as before.
        continue;
      }
      for (const id of projectReferences(profile)) references.add(id);
    }
    await prefetchRecords(state, reads, [documentId, ...references]);
    return { references, rows: await documentRows(tx, reads, [...references]) };
  }

  /**
   * `ProjectResolved` of a project the caller may read (readProject).
   * `known`: the page's `pageReads`; when it does not hold every reference
   * of the shown text, they are read here.
   */
  async function resolve(tx, actor, state, found, known = undefined) {
    const { d, r } = found;
    const profile = profileOf(r.yaml);
    const contributors = Array.isArray(profile.contributors)
      ? profile.contributors
      : [];
    const names = await people(tx, [
      d.ownerId,
      profile.owner?.subject ?? "",
      ...contributors.map((p) => p.subject),
    ]);
    // DG-337: every referenced document in a few set statements first; each
    // is still decided on its own below.
    const references = projectReferences(profile);
    let rows = known?.rows;
    if (
      references.length &&
      (!known || references.some((id) => !known.references.has(id)))
    ) {
      const reads = documentSetReads(tx, state);
      await prefetchRecords(state, reads, references);
      rows = await documentRows(tx, reads, references);
    }
    const one = async (ref, picture) => {
      const id = wsDocumentId(ref);
      return id ? asset(tx, actor, state, id, picture, rows) : null;
    };
    const many = async (list, picture) => {
      const out = [];
      for (const id of ids(list))
        out.push(await asset(tx, actor, state, id, picture, rows));
      return out;
    };
    const products = async (list) => {
      const out = [];
      for (const id of ids(list).slice(0, PAGE_PRODUCTS)) {
        const product = await projectProduct(tx, actor, state, id, rows);
        if (product) out.push(product);
      }
      // DG-338: each chip names its icon's version, read in one request.
      return withIcons(tx, actor, state, out);
    };
    const owner = names.get(profile.owner?.subject) ?? null;
    // A reader of the publication alone sees what GET /published/... shows of
    // the document: never the draft's title, head, version or ETag.
    const head = found.view === "head";
    const document = head
      ? projectAuthoringDocument({
          ...documentFields({ ...d, owner: names.get(d.ownerId) }, found.facts),
          ...(found.reader ? { canEdit: false } : {}),
        })
      : projectPublishedDocumentItem(publishedItem(found.p, found.facts));
    const value = {
      document,
      etag: head ? etagOf(d) : null,
      revisionId: r.id,
      publicationId: found.publicationId,
      project: {
        name: str(profile.name) ?? document.title,
        slug: str(profile.slug),
        type: str(profile.type),
        stage: str(profile.stage),
        summary: str(profile.summary),
        archivedReason: str(profile.archivedReason),
        image: await one(profile.image, true),
        about: await one(profile.about, false),
        releases: await one(profile.releases, false),
        gallery: await many(profile.gallery, true),
        owner,
        contributors: contributors
          .filter((p) => names.has(p.subject))
          .map((p) => ({ ...names.get(p.subject), since: p.since })),
        products: await products(profile.products),
        related: await many(profile.related, false),
        links: Array.isArray(profile.links) ? profile.links : [],
        tags: await projectTags(tx, d.folderId, profile),
        attributes:
          profile.attributes && typeof profile.attributes === "object"
            ? profile.attributes
            : {},
      },
      // Open applications for the owner and co-owners only (contract §4).
      applications: {
        open: (await manages(tx, actor, state, found, profile))
          ? await applicationDtos(
              tx,
              await tx.projects.applications(d.id, { status: "open" }),
            )
          : [],
      },
      ...(await followState(tx, actor, d.id, profile)),
      diagnostics: Array.isArray(r.diagnostics) ? r.diagnostics : [],
    };
    return validateManagedModel("ProjectResolved", value);
  }

  async function getProject({ actor, documentId }) {
    requireUuid(documentId);
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await prefetchTree(tx, state);
      const known = await pageReads(tx, state, documentId);
      const value = await resolve(
        tx,
        actor,
        state,
        await readProject(tx, actor, state, documentId),
        known,
      );
      return { value, etag: value.etag };
    });
  }

  /**
   * One internal page of the list: `{ items, nextPosition, exhausted,
   * policyVersion }` (the route seals the cursor).
   */
  async function listProjects({
    actor,
    filters = {},
    position = null,
    limit = 50,
  }) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new StoreError("invalid-input");
    const scope = filters.scope ?? "all";
    if (!SCOPES.includes(scope)) throw new StoreError("invalid-input");
    for (const key of ["product", "owner"])
      if (filters[key] !== undefined) requireUuid(filters[key]);
    const start = decodePosition(position);
    let words = null,
      match = null;
    if (filters.q !== undefined) {
      if (typeof filters.q !== "string" || !filters.q.trim())
        throw new StoreError("invalid-input");
      if (typeof loadEngine !== "function") throw new StoreError("unavailable");
      const engine = await loadEngine();
      if (
        typeof engine.matchDocumentText !== "function" ||
        typeof engine.queryWords !== "function"
      )
        throw new StoreError("unavailable");
      words = engine
        .queryWords(filters.q)
        .map((w) => w.replaceAll("\0", "\n").toWellFormed());
      if (!words.length || words.length > MAX_QUERY_WORDS)
        throw new StoreError("invalid-input");
      const matches = (title, text, query) =>
        engine.matchDocumentText({ title, text, query, kind: "project" }) !==
        null;
      // DG-319: the project's tags are its folder's, no longer in its text;
      // each word matches the text or one of the tags (case- and
      // diacritic-folded like the words).
      const fold = (s) =>
        s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      match = ({ title, text, tags }) => {
        if (matches(title, text, filters.q)) return true;
        const folded = tags.map(fold);
        const inTags = (w) => folded.some((t) => t.includes(w));
        return (
          words.some(inTags) &&
          words.every((w) => inTags(w) || matches(title, text, w))
        );
      };
    }
    return c.store
      .read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await prefetchTree(tx, state);
        // DG-262: the projects the caller follows explicitly.
        const followed =
          scope === "following" ? await tx.projects.followedBy(actor.id) : null;
        const ready =
          words !== null &&
          (await tx.readModels.documents.searchIndexReady?.()) === true;
        const items = [];
        let after = start,
          examined = 0,
          lastReturned = null,
          outcome = null;
        scanning: while (outcome === null) {
          if (examined >= pageCandidates) {
            outcome = "budget";
            break;
          }
          const batch = Math.min(BATCH, pageCandidates - examined);
          const rows = await tx.projects.candidates({
            personalOwnerId: scope === "mine" ? actor.id : null,
            after,
            limit: batch + 1,
            words: ready ? words : null,
          });
          const exhausted = rows.length <= batch;
          const page = rows.slice(0, batch);
          let sets;
          try {
            sets = await listReads(tx, state, page);
          } catch (e) {
            // As a card's: past the first examined candidate, a budget
            // refusal ends the page with what it has.
            if (examined > 0 && budgetStop(e)) {
              outcome = "budget";
              break;
            }
            throw e;
          }
          for (const row of page) {
            let item;
            try {
              item = await card(tx, actor, state, row, sets);
            } catch (e) {
              if (examined > 0 && budgetStop(e)) {
                outcome = "budget";
                break scanning;
              }
              throw e;
            }
            examined++;
            after = { at: row.cursorAt, id: row.documentId };
            if (
              item === undefined ||
              !passes(actor, { ...filters, scope, followed }, item) ||
              (match &&
                !match({
                  title: item.card.name,
                  text: item.text,
                  tags: item.card.tags,
                }))
            )
              continue;
            if (items.length === limit) {
              outcome = "more";
              break scanning;
            }
            items.push(item);
            lastReturned = row;
          }
          if (exhausted && outcome === null) outcome = "exhausted";
        }
        // The owners' display names and (DG-262) the explicit followers of
        // the page's projects, in one read for the page.
        const { names, followers } = await namesAndFollowers(
          tx,
          items.map((i) => str(i.profile.owner?.subject) ?? ""),
          items.map((i) => i.card.documentId),
        );
        const cards = items.map((i) => {
          const audience = new Set([
            ...projectMembers(i.profile),
            ...(followers.get(i.card.documentId) ?? []),
          ]);
          return validateManagedModel("ProjectCard", {
            ...i.card,
            owner: names.get(i.profile.owner?.subject) ?? null,
            following: audience.has(actor.id),
            followerCount: audience.size,
          });
        });
        const policyVersion = String(tx.policyEpoch);
        if (outcome === "exhausted")
          return {
            items: cards,
            nextPosition: null,
            exhausted: true,
            policyVersion,
          };
        const next =
          outcome === "more"
            ? lastReturned
            : after && { cursorAt: after.at, documentId: after.id };
        if (!next) throw new StoreError("capacity-exceeded");
        return {
          items: cards,
          nextPosition: encodePosition(next),
          exhausted: false,
          policyVersion,
        };
      })
      .catch((e) => {
        if (e?.code === "read-budget-exceeded")
          throw new StoreError("capacity-exceeded");
        throw e;
      });
  }

  /**
   * Creates a project (contract §4): a project folder `name` in
   * `parentFolderId` with the caller as its only owner, and in it the
   * project file (`stage: planning`, `owner` the caller), in one
   * transaction. The parent is the caller's own Personal root or any folder
   * below it (DG-297; anyone who may create there), or Public › Projects itself
   * or below it (administrators only). A Public slug must be free.
   */
  async function createProject({
    actor,
    input: request,
    requestId,
    revisionKind,
  }) {
    const input = validateRequest("CreateProject", request);
    commandAudit(actor, "folder.create", requestId);
    // Everyone reads Public › Projects, so someone who is not an
    // administrator learns nothing new from a 403 there (contract §4);
    // the create's own authorization below answers every refusal 404. The
    // check inside the folder's transaction stays decisive.
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (!(await folderAccess(tx, actor, state, input.parentFolderId))) return;
      const slots = await areaSlotsOf(tx, c, state, input.parentFolderId);
      if (
        (slots.find((slot) => slot !== null) ?? null) === "public-projects" &&
        !(await administrators.evidence(tx, { actor, now: state.now }))
      )
        throw new StoreError("forbidden");
    });
    const text = newProjectText({
      name: input.name,
      slug: input.slug,
      type: input.type,
      summary: input.summary,
      ownerId: actor.id,
    });
    const handle = await content.prepareProjectFile({
      actor,
      parentFolderId: input.parentFolderId,
      title: input.name,
      text,
      requestId,
      ...(revisionKind === undefined ? {} : { revisionKind }),
    });
    return folders.createProjectFolder({
      actor,
      parentId: input.parentFolderId,
      name: input.name,
      requestId,
      async within(tx, { state, folder }) {
        const slots = await areaSlotsOf(tx, c, state, input.parentFolderId);
        const home = slots.find((slot) => slot !== null) ?? null;
        if (home === "public-projects") {
          if (!(await administrators.evidence(tx, { actor, now: state.now })))
            throw new StoreError("forbidden");
          await freeProjectSlug(tx, { kind: "project", text });
        } else if (home === PERSONAL_ROOT_MARK) {
          const areaOwner = await tx.readModels.folders.personalArea({
            tenantId,
            id: input.parentFolderId,
            maxDepth: c.settings.limits.maxFolderDepth - 1,
          });
          if (areaOwner !== actor.id) throw new StoreError("project-placement");
        } else throw new StoreError("project-placement");
        const placed = await content.placeProjectFile(tx, {
          actor,
          handle,
          folderId: folder.id,
        });
        return { value: { document: placed.value }, etag: placed.etag };
      },
    });
  }

  /**
   * Edits a project file key by key (contract §4 setProject): `patch` keys
   * of contract §1 less `contributors` and `stage`; a key set to null is
   * removed, an absent key kept as written. One revision through the
   * ordinary save (its checks, the title and folder rename, the owner's
   * grant), under `If-Match`. Answers the resolved project.
   *
   * DG-262: a changed `owner` is a hand-over (only the owner or an
   * administrator; profile-save.mjs decides): the new owner also leaves
   * `contributors`, so that save runs as a project flow.
   */
  async function setProject({
    actor,
    documentId,
    input,
    ifMatch,
    requestId,
    revisionKind,
  }) {
    requireUuid(documentId);
    if (input && typeof input === "object" && !Array.isArray(input))
      for (const key of ["stage"])
        if (Object.hasOwn(input, key)) throw new StoreError("invalid-input");
    if (
      input &&
      typeof input === "object" &&
      Object.hasOwn(input, "contributors")
    )
      throw new StoreError("profile-key-readonly");
    const { tags: tagChange, ...patch } = validateRequest("SetProject", input);
    const nextTags =
      tagChange === undefined
        ? undefined
        : tagChange === null
          ? []
          : normalizeTagList(tagChange);
    const head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await readProject(tx, actor, state, documentId);
      if (found.view !== "head" || found.reader)
        throw new StoreError("forbidden");
      return found;
    });
    // DG-319: the tags go to the project folder (its tags are the project's),
    // after any YAML change has been saved; tags alone save no revision.
    const saveTags = async () => {
      if (nextTags === undefined) return;
      const audit = commandAudit(actor, FOLDER_TAGS_AUDIT_ACTION, requestId);
      await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await readProject(tx, actor, state, documentId);
        if (found.view !== "head" || found.reader)
          throw new StoreError("forbidden");
        await writeFolderTags(tx, {
          folderId: found.d.folderId,
          next: nextTags,
          audit,
        });
      });
    };
    if (!Object.keys(patch).length) {
      await saveTags();
      return getProject({ actor, documentId });
    }
    let yaml = patchProjectText(head.r.yaml, patch);
    const owner = patch.owner?.subject;
    if (
      typeof owner === "string" &&
      owner !== profileOf(head.r.yaml).owner?.subject
    ) {
      yaml = ownerProjectText(yaml, owner);
      if (!REVISION_KINDS.includes(revisionKind))
        throw new StoreError("invalid-input");
      await flowSave({
        actor,
        documentId,
        head,
        yaml,
        ifMatch,
        requestId,
        revisionKind,
        action: "document.write",
      });
      await saveTags();
      return getProject({ actor, documentId });
    }
    await content.save({
      actor,
      documentId,
      input: {
        expectedRevisionId: head.d.headRevisionId,
        yaml,
        schemaVersion: head.r.schemaVersion,
        summary: "",
      },
      ifMatch,
      requestId,
      ...(revisionKind === undefined ? {} : { revisionKind }),
    });
    await saveTags();
    return getProject({ actor, documentId });
  }

  /**
   * Moves the project's stage (contract §4 `PUT …/stage`, DG-261): `input`
   * `{ stage, reason? }`, `reason` only with `archived`. The owner, a
   * co-owner of the project folder and, in Public, an administrator (an
   * owner of every Public folder) may move it; another reader is
   * `forbidden`, someone who cannot read it `not-found`. One revision with
   * the summary "Moved to <Stage>" through the prepared save (its checks,
   * If-Match, audited `project.stage`). A project in Public › Projects with
   * a current publication is published at that revision in the same
   * transaction, self-approved through the review services' core as a
   * folder publication's item is; a failure there writes nothing. After
   * the commit its members, except the mover, get a `project-stage` entry.
   * Answers the resolved project.
   */
  async function setProjectStage({
    actor,
    documentId,
    input,
    ifMatch,
    requestId,
    revisionKind,
  }) {
    requireUuid(documentId);
    const { stage, reason } = validateRequest("SetProjectStage", input);
    if (reason !== undefined && stage !== "archived")
      throw new StoreError("invalid-input");
    if (![undefined, "edit", "mcp"].includes(revisionKind))
      throw new StoreError("invalid-input");
    commandAudit(actor, "project.stage", requestId);
    const head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await readProject(tx, actor, state, documentId);
      if (found.view !== "head" || found.reader)
        throw new StoreError("forbidden");
      const place = await folderAccess(tx, actor, state, found.d.folderId);
      if (
        !setsStage(
          actor,
          state,
          profileOf(found.r.yaml),
          place?.facts ?? null,
          found.d.folderId,
        )
      )
        throw new StoreError("forbidden");
      const slots = await areaSlotsOf(tx, c, state, found.d.folderId);
      return {
        ...found,
        publish:
          (slots.find((slot) => slot !== null) ?? null) === "public-projects" &&
          found.d.publicationId != null,
      };
    });
    const yaml = stageProjectText(head.r.yaml, { stage, reason });
    const summary = stageSummary(stage);
    if (
      head.publish &&
      typeof reviewServices?.publishDocumentProposal !== "function"
    )
      throw new StoreError("unavailable");
    const profile = head.publish
      ? await preparation.prepareCompatibility()
      : null;
    const handle = await content.preparedCommands.prepareSave(
      {
        actor,
        documentId,
        input: {
          expectedRevisionId: head.d.headRevisionId,
          yaml,
          schemaVersion: head.r.schemaVersion,
          summary,
          // The proposal that publishes the move names the current
          // publication as its base, so the revision is saved against it
          // (a later publication in between is `stale-base`, 409).
          ...(head.publish
            ? { reviewBasePublicationId: head.d.publicationId }
            : {}),
        },
        ifMatch,
        requestId,
      },
      {
        action: "project.stage",
        ...(revisionKind === undefined ? {} : { revisionKind }),
      },
    );
    const publicationId = await c.store.transaction(
      async (tx) => {
        await content.preparedCommands.execute(tx, {
          actor,
          prepared: handle,
        });
        if (!head.publish) return null;
        const state = await c.authenticate(tx, actor);
        const d = await tx.documents.get(documentId);
        // A published project's slug must stay free in Public (approve).
        await freeProjectSlug(tx, {
          kind: "project",
          text: yaml,
          except: d.id,
        });
        const proposal = await tx.proposals.insert({
          targetDocumentId: d.id,
          submittedDocumentId: d.id,
          submittedRevisionId: d.headRevisionId,
          expectedPublicationId: d.publicationId,
          authorId: actor.id,
          tenantId,
          submittedTitle: d.title,
          submittedKind: "project",
          submissionSummary: summary,
          audit: commandAudit(actor, "project.stage", requestId),
        });
        const f = await c.load(tx, actor, state, "publication.approve", {
          kind: "proposal",
          id: proposal.id,
        });
        requireDecision(
          authorizePublicationApprover({
            actor,
            proposalId: proposal.id,
            facts: f,
            now: state.now,
          }),
        );
        const { pub } = await reviewServices.publishDocumentProposal(
          tx,
          actor,
          state,
          {
            f,
            p: f.proposals[proposal.id],
            comment: "",
            requestId,
            changes: { catalog: false },
            profile,
            switchCopies: false,
          },
        );
        return pub.id;
      },
      {
        policyMutation: content.preparedCommands.requiresPolicyMutation(handle),
      },
    );
    if (publicationId !== null && notifier) {
      // DG-262: members and explicit followers, each once (contract §5).
      const recipientIds = await c.store.read((tx) =>
        projectAudience(tx, documentId, profileOf(yaml)),
      );
      await notifier.deliver({
        event: "project-stage",
        actorId: actor.id,
        documentId,
        publicationId,
        recipientIds,
      });
    }
    return getProject({ actor, documentId });
  }

  /**
   * One revision of project file `documentId` written by a project flow
   * (DG-262: it may change `contributors`) through the prepared save (its
   * checks, If-Match, the owner rule and grant of profile-save.mjs), then
   * `within(tx)` in the same transaction; returns what `within` returns.
   */
  async function flowSave({
    actor,
    documentId,
    head,
    yaml,
    summary = "",
    ifMatch,
    requestId,
    revisionKind,
    action,
    within = null,
  }) {
    const handle = await content.preparedCommands.prepareSave(
      {
        actor,
        documentId,
        input: {
          expectedRevisionId: head.d.headRevisionId,
          yaml,
          schemaVersion: head.r.schemaVersion,
          summary,
        },
        ifMatch,
        requestId,
      },
      {
        action,
        profileFlow: true,
        ...(revisionKind === undefined ? {} : { revisionKind }),
      },
    );
    return c.store.transaction(
      async (tx) => {
        await content.preparedCommands.execute(tx, { actor, prepared: handle });
        return within ? within(tx) : null;
      },
      {
        policyMutation:
          within !== null ||
          content.preparedCommands.requiresPolicyMutation(handle),
      },
    );
  }

  /**
   * The project's head for a people flow: `readProject` as an author of its
   * drafts (a reader of them, or of its publication alone, is `forbidden`)
   * with its `profile`, whether the caller `manages` it, the document ETag
   * and today's date.
   */
  async function flowHead(tx, actor, state, documentId) {
    const found = await readProject(tx, actor, state, documentId);
    if (found.view !== "head" || found.reader)
      throw new StoreError("forbidden");
    const profile = profileOf(found.r.yaml);
    return {
      ...found,
      profile,
      manages: await manages(tx, actor, state, found, profile),
      etag: etagOf(found.d),
      today: dayOf(state.now),
    };
  }

  /**
   * *Add person* (contract §4 `PUT …/contributors`): `input` `{ subjects }`
   * replaces the project's contributors, under `If-Match`, by the owner or a
   * co-owner (else `forbidden`). Each is a subject ID or a colleague chosen
   * from the directory (`OwnerSelection`, resolved as the folder owner path
   * does once the manager right is checked: one who never signed in becomes
   * a person, a refused one is `not-found`). Each is an active person of the
   * tenant, not the owner (else `invalid-input`); a subject ID at most once,
   * a chosen colleague already listed written once; a kept
   * contributor keeps `since`, a new one gets today. In the same
   * transaction a new contributor gains the folder-owner grant and a dropped
   * one loses it. Answers the resolved project.
   */
  async function setProjectContributors({
    actor,
    documentId,
    input,
    ifMatch,
    requestId,
    revisionKind,
  }) {
    requireUuid(documentId);
    const { subjects: people } = validateRequest(
      "SetProjectContributors",
      input,
    );
    if (!REVISION_KINDS.includes(revisionKind))
      throw new StoreError("invalid-input");
    const named = people.filter((person) => typeof person === "string");
    if (new Set(named).size !== named.length)
      throw new StoreError("invalid-input");
    commandAudit(actor, "project.contributors", requestId);
    const head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await flowHead(tx, actor, state, documentId);
      if (!found.manages) throw new StoreError("forbidden");
      const known = await tx.comments.subjects(tenantId, named);
      if (known.length !== named.length) throw new StoreError("invalid-input");
      return found;
    });
    // Only now, the manager right checked, may a chosen colleague become a person.
    const subjects = await subjectsOf(actor, people);
    if (subjects.includes(head.profile.owner?.subject))
      throw new StoreError("invalid-input");
    const before = contributorsOf(head.profile);
    const since = new Map(before.map((p) => [p.subject, p.since]));
    const list = subjects.map((subject) => ({
      subject,
      since: since.get(subject) ?? head.today,
    }));
    const added = subjects.filter((id) => !since.has(id));
    const dropped = before
      .map((p) => p.subject)
      .filter((id) => !subjects.includes(id));
    await flowSave({
      actor,
      documentId,
      head,
      yaml: contributorsProjectText(head.r.yaml, list),
      ifMatch,
      requestId,
      revisionKind,
      action: "project.contributors",
      within: async (tx) => {
        // Re-checked in the write's own transaction: a manager right lost
        // after the read above grants and revokes nothing.
        const state = await c.authenticate(tx, actor);
        if (!(await flowHead(tx, actor, state, documentId)).manages)
          throw new StoreError("forbidden");
        const place = { actor, tenantId, folderId: head.d.folderId, requestId };
        for (const subjectId of added)
          await grantOwner(tx, { ...place, subjectId });
        for (const subjectId of dropped)
          await revokeOwner(tx, { ...place, subjectId });
      },
    });
    return getProject({ actor, documentId });
  }

  /**
   * The owner hand-over (contract §4 `PUT …/owner`, owner decision
   * 2026-10-26): `input` `{ subject }` (a subject ID or a colleague chosen
   * from the directory, resolved as `setProjectContributors` does once the
   * right is checked), under `If-Match`. The owner hands
   * the project to a co-owner of its folder (else `project-owner-target`,
   * 409); an administrator to any active person, who gains the folder-owner
   * grant. Anyone else is `forbidden`. The new owner leaves `contributors`;
   * the former owner keeps their folder-owner grant. Answers the resolved
   * project.
   */
  async function setProjectOwner({
    actor,
    documentId,
    input,
    ifMatch,
    requestId,
    revisionKind,
  }) {
    requireUuid(documentId);
    const { subject: chosen } = validateRequest("SetProjectOwner", input);
    if (!REVISION_KINDS.includes(revisionKind))
      throw new StoreError("invalid-input");
    commandAudit(actor, "project.owner", requestId);
    const head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await flowHead(tx, actor, state, documentId);
      if (
        found.profile.owner?.subject !== actor.id &&
        !(await administrators.evidence(tx, { actor, now: state.now }))
      )
        throw new StoreError("forbidden");
      return found;
    });
    const [subject] = await subjectsOf(actor, [chosen]);
    if (head.profile.owner?.subject !== subject)
      await flowSave({
        actor,
        documentId,
        head,
        yaml: ownerProjectText(head.r.yaml, subject),
        ifMatch,
        requestId,
        revisionKind,
        action: "project.owner",
      });
    return getProject({ actor, documentId });
  }

  /**
   * Applies to contribute (contract §4 `POST …/applications`): `input`
   * `{ note }` (at most 1,000 characters). Anyone who may read the project
   * may apply; a member (owner or contributor, of its head) or a co-owner
   * of its folder is `project-member` (409), an applicant with an open
   * application `project-application-open` (409). Audited `project.apply`.
   * After the commit the owner and the folder's co-owners get a
   * `project-application` entry. Answers the `Application`.
   */
  async function applyToProject({ actor, documentId, input, requestId }) {
    requireUuid(documentId);
    const { note } = validateRequest("ApplyToProject", input);
    commandAudit(actor, "project.apply", requestId);
    const { value, owner, folderId } = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await readProject(tx, actor, state, documentId);
      const head = profileOf(await tx.projects.headText(documentId));
      if (
        projectMembers(head).includes(actor.id) ||
        (await manages(tx, actor, state, found, head))
      )
        throw new StoreError("project-member");
      const open = await tx.projects.applications(documentId, {
        status: "open",
        applicantId: actor.id,
      });
      if (open.length) throw new StoreError("project-application-open");
      const row = await tx.projects.insertApplication({
        id: randomUUID(),
        projectDocumentId: documentId,
        applicantId: actor.id,
        note,
      });
      await tx.audit.append({
        actorId: actor.id,
        action: "project.apply",
        resourceId: documentId,
        requestId,
        details: { applicationId: row.id },
      });
      return {
        value: (await applicationDtos(tx, [row]))[0],
        owner: head.owner?.subject ?? null,
        folderId: found.d.folderId,
      };
    });
    if (notifier)
      await notifier.deliver({
        event: "project-application",
        actorId: actor.id,
        documentId,
        applicationId: value.id,
        folderId,
        recipientIds: owner ? [owner] : [],
      });
    return value;
  }

  /**
   * The applications to a project (contract §4 `GET …/applications`):
   * every one for its owner and co-owners, else the caller's own; newest
   * first, optionally of one `status`. `{ items: Application[], nextCursor:
   * null }`.
   */
  async function listApplications({ actor, documentId, status = null }) {
    requireUuid(documentId);
    if (
      status !== null &&
      !Object.values(DECIDED).concat("open").includes(status)
    )
      throw new StoreError("invalid-input");
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await readProject(tx, actor, state, documentId);
      const all = await manages(
        tx,
        actor,
        state,
        found,
        profileOf(found.r.yaml),
      );
      const rows = await tx.projects.applications(documentId, {
        status,
        applicantId: all ? null : actor.id,
      });
      // Not paged: at most 1,000 rows (the repository's limit).
      return { items: await applicationDtos(tx, rows), nextCursor: null };
    });
  }

  /**
   * Decides application `applicationId` (contract §4 `POST
   * …/applications/{id}/decision`): `input` `{ decision, comment? }`.
   * `approve` and `decline` are the owner's and the co-owners'; `withdraw`
   * the applicant's. Someone who may not see the application (neither a
   * manager nor its applicant) gets `not-found`, a manager withdrawing or
   * an applicant deciding `forbidden`, a decided application
   * `application-decided` (409).
   *
   * - approve: the applicant's `contributors` entry (`since` today), the
   *   decision and their folder-owner grant in one transaction: a failure
   *   leaves none of them. A concurrent save of the project re-reads it and
   *   tries again (three attempts).
   * - decline: the decision with the comment.
   * - withdraw: the decision.
   *
   * Audited `project.application.<decision>`. After the commit an approval
   * or a decline notifies the applicant. Answers the `Application`.
   */
  async function decideApplication({
    actor,
    documentId,
    applicationId,
    input,
    requestId,
    revisionKind,
  }) {
    requireUuid(documentId);
    requireUuid(applicationId);
    const { decision, comment = null } = validateRequest(
      "DecideApplication",
      input,
    );
    if (!REVISION_KINDS.includes(revisionKind))
      throw new StoreError("invalid-input");
    const action = `project.application.${decision}`;
    commandAudit(actor, action, requestId);
    const decide = async (tx, application) => {
      const decided = await tx.projects.decideApplication({
        id: application.id,
        status: DECIDED[decision],
        deciderId: actor.id,
        comment,
      });
      if (!decided) throw new StoreError("application-decided");
      await tx.audit.append({
        actorId: actor.id,
        action,
        resourceId: documentId,
        requestId,
        details: { applicationId: application.id },
      });
      return decided;
    };
    /** The application as the caller may decide it, re-read each attempt. */
    const read = (tx, state) =>
      (async () => {
        const found = await readProject(tx, actor, state, documentId);
        const a = await tx.projects.application(applicationId);
        if (!a || a.projectDocumentId !== documentId)
          throw new StoreError("not-found");
        const profile = profileOf(found.r.yaml);
        const manager = await manages(tx, actor, state, found, profile);
        const applicant = a.applicantId === actor.id;
        if (!manager && !applicant) throw new StoreError("not-found");
        if (decision === "withdraw" ? !applicant : !manager)
          throw new StoreError("forbidden");
        if (a.status !== "open") throw new StoreError("application-decided");
        return { found, a };
      })();
    let decided;
    if (decision !== "approve")
      decided = await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { a } = await read(tx, state);
        return decide(tx, a);
      });
    else
      for (let attempt = 1; ; attempt++) {
        const head = await c.store.read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const { a } = await read(tx, state);
          return { ...(await flowHead(tx, actor, state, documentId)), a };
        });
        // The write re-checks the decider and the application in its own
        // transaction (authenticated there), so a right lost after the read
        // above writes nothing.
        const grant = async (tx, state) => {
          const { a } = await read(tx, state);
          const value = await decide(tx, a);
          await grantOwner(tx, {
            actor,
            tenantId,
            folderId: head.d.folderId,
            subjectId: a.applicantId,
            requestId,
          });
          return value;
        };
        try {
          decided = projectMembers(head.profile).includes(head.a.applicantId)
            ? await c.store.transaction(
                async (tx) => {
                  const state = await c.authenticate(tx, actor);
                  return grant(tx, state);
                },
                { policyMutation: true },
              )
            : await flowSave({
                actor,
                documentId,
                head,
                yaml: contributorsProjectText(head.r.yaml, [
                  ...contributorsOf(head.profile),
                  { subject: head.a.applicantId, since: head.today },
                ]),
                ifMatch: head.etag,
                requestId,
                revisionKind,
                action,
                within: async (tx) =>
                  grant(tx, await c.authenticate(tx, actor)),
              });
          break;
        } catch (e) {
          if (
            attempt < APPROVE_ATTEMPTS &&
            ["precondition-failed", "conflict"].includes(e?.code)
          )
            continue;
          throw e;
        }
      }
    if (notifier && decision !== "withdraw")
      await notifier.deliver({
        event:
          decision === "approve"
            ? "project-application-approved"
            : "project-application-declined",
        actorId: actor.id,
        documentId,
        applicationId,
        recipientIds: [decided.applicantId],
      });
    return c.store.read(
      async (tx) => (await applicationDtos(tx, [decided]))[0],
    );
  }

  /**
   * Follows or unfollows a project (contract §4 `PUT` / `DELETE …/follow`):
   * anyone who may read it. Members follow implicitly: following needs no
   * row, unfollowing is `project-member` (409). Not audited (a personal
   * setting, like a reader mark). Answers `{ following, followerCount }`.
   */
  async function setFollow({ actor, documentId, follow }) {
    requireUuid(documentId);
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await readProject(tx, actor, state, documentId);
      const member = projectMembers(
        profileOf(await tx.projects.headText(documentId)),
      ).includes(actor.id);
      if (follow && !member) await tx.projects.follow(documentId, actor.id);
      if (!follow) {
        if (member) throw new StoreError("project-member");
        await tx.projects.unfollow(documentId, actor.id);
      }
      return validateManagedModel(
        "ProjectFollow",
        await followState(tx, actor, documentId, profileOf(found.r.yaml)),
      );
    });
  }

  /**
   * *Add release* (contract §6, MCP `project_release_add`): a new release at
   * the top of the project's releases document: `input` `{ version?, date?,
   * changes? }` (`version` defaults to the previous one's last number
   * incremented, else `v0.1.0`; `date` to today; no changes is one empty
   * bullet). The caller must author the project's head. A project without a
   * releases document gets one first (`<name> releases`, front matter
   * `kind: release-notes`, in the project folder) and its file names it:
   * both in one transaction (DG-445), before the release is saved, so a
   * link the project file refuses (a stale If-Match, 412, when the file
   * changed since it was read) leaves no releases document behind; the
   * caller adds the release again. The release is a draft revision saved
   * against the releases document's current publication (its review base),
   * so it can be proposed as it is; publishing it is a proposal.
   * Answers `{ documentId, created, version, date, revisionId, etag }`.
   */
  async function addProjectRelease({ actor, documentId, input, requestId }) {
    requireUuid(documentId);
    const {
      version,
      date,
      changes = [],
    } = validateRequest("AddProjectRelease", input);
    commandAudit(actor, "document.write", requestId);
    let head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      return flowHead(tx, actor, state, documentId);
    });
    let releasesId = wsDocumentId(head.profile.releases);
    const created = releasesId === null;
    if (created) {
      // DG-443: the project file must take the link before the releases document exists, so a
      // text the link's edit refuses (past a YAML write bound: 422 with the bound's diagnostics;
      // unreadable: invalid-input) leaves no releases document behind. The same edit, with a
      // placeholder id of the same shape, refuses exactly what the edit after the create would,
      // its result included: a text in bounds that the link pushes past one (422 as above).
      requireStoredBounds(
        patchProjectText(head.r.yaml, { releases: `ws/${randomUUID()}` }),
      );
      const name = str(head.profile.name) ?? head.d.title;
      const title = `${name} releases`.slice(0, 512);
      // DG-445: the create and the link are one transaction, so a link the project file refuses
      // (a stale If-Match when it changed since the read above: 412; any other refusal) rolls
      // the create back and leaves no releases document. The document's id is chosen first, so
      // the link names it; the link's save is prepared inside the transaction, after the create,
      // because its capture pins the releases document's first revision.
      const made = await content.preparedCommands.prepareCreate(
        {
          actor,
          input: {
            folderId: head.d.folderId,
            title,
            kind: "doc",
            yaml: `---\nkind: release-notes\ntitle: ${JSON.stringify(title)}\n---\n`,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId,
        },
        { documentId: randomUUID(), revisionKind: "mcp", headingIds: true },
      );
      // Unlike content.create and content.save, these two writes skip settled()'s namespace
      // retry: namespaceChanged marks only catalog-registration refusals (source-selection.mjs
      // namespaceChanged) and neither the releases document nor the project file has a catalog
      // source.
      releasesId = await c.store.transaction(
        async (tx) => {
          const document = (
            await content.preparedCommands.execute(tx, {
              actor,
              prepared: made,
            })
          ).value;
          // The link's preparation (its capture and sources.inspect of the project text) runs
          // in this open write transaction, holding the new row and the policy lock briefly;
          // cheap for a short project file.
          const link = await content.preparedCommands.prepareSave(
            {
              actor,
              documentId,
              input: {
                expectedRevisionId: head.d.headRevisionId,
                yaml: patchProjectText(head.r.yaml, {
                  releases: `ws/${document.id}`,
                }),
                schemaVersion: head.r.schemaVersion,
                summary: "",
              },
              ifMatch: head.etag,
              requestId,
            },
            { revisionKind: "mcp", headingIds: true, tx },
          );
          // The link changes only `releases`, never the owner, so it makes no policy change (the
          // store would refuse one here: the transaction holds the policy row shared).
          await content.preparedCommands.execute(tx, { actor, prepared: link });
          return document.id;
        },
        {
          policyMutation: content.preparedCommands.requiresPolicyMutation(made),
        },
      );
    }
    const doc = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const { rows } = await tx.query(
        "SELECT head_revision_id,publication_id FROM documents WHERE id=$1 AND deleted_at IS NULL AND kind='doc'",
        [releasesId],
      );
      const found = rows[0]
        ? await authoredHead(
            tx,
            actor,
            state,
            releasesId,
            rows[0].head_revision_id,
          )
        : null;
      if (!found?.r || found.reader) throw new StoreError("forbidden");
      return {
        ...found,
        publicationId: rows[0].publication_id,
        today: dayOf(state.now),
      };
    });
    const release = addReleaseText(doc.r.yaml, {
      version,
      date: date ?? doc.today,
      changes,
    });
    const saved = await content.save({
      actor,
      documentId: releasesId,
      input: {
        expectedRevisionId: doc.d.headRevisionId,
        yaml: prepareMarkdownForSave(release.text, doc.r.yaml),
        schemaVersion: doc.r.schemaVersion,
        summary: `Added release ${release.version}`,
        // Saved against the current publication, so the release can be
        // proposed as it is (proposal_submit's expectedPublicationId).
        reviewBasePublicationId: doc.publicationId,
      },
      ifMatch: etagOf(doc.d),
      requestId,
      revisionKind: "mcp",
    });
    return {
      documentId: releasesId,
      created,
      version: release.version,
      date: release.date,
      revisionId: saved.value.id,
      etag: saved.etag,
    };
  }

  // ---------------------------------------------------------------------
  // DG-256 products (RS-22 contract §5, §6): the tree, the resolved product
  // and create. Product files share the project file's readers (readProject
  // with kind `product`), assets (asset) and people (people).
  // ---------------------------------------------------------------------

  /** The product profile of a product file's text (`{}` when unreadable). */
  const productOf = (text) =>
    typeof text === "string"
      ? (inspectProfileDescriptor("product", text).profile ?? {})
      : {};

  /**
   * The text of a product file a folder row of `tx.products.subtree` shows
   * the caller, or undefined: a shared file's current publication, else its
   * head (as `Folder.profile`); the caller's own private draft its head.
   */
  function nodeText(actor, file) {
    if (!file) return undefined;
    if (file.visibility !== "shared" && file.ownerId !== actor.id)
      return undefined;
    return file.publicationText ?? file.headText ?? undefined;
  }

  /**
   * `ProductTreeNode[]` of the folders below `rootId` the caller may read,
   * `maxDepth` levels deep: a product folder is a `ProductNode` whose
   * `children` are the nearest product folders below it (authored order of
   * its `children`, then the others by name), any other folder a group
   * (`group: true`) with its own tree. An unreadable folder hides its
   * subtree. DG-314: `include` (a subset of PRODUCT_LIST_INCLUDES) adds
   * those keys of each product file as written: `attributes` (the
   * well-formed ones), `gallery` (document ids in order) and `defaults`
   * (`{icon, illustration, documentation, presentation}`, each a document id
   * or null; a catalog icon is `iconCatalog`). product reads resolve them.
   */
  async function productTree(tx, actor, state, rootId, maxDepth, include = []) {
    const rows = await tx.products.subtree(rootId, maxDepth);
    const byParent = new Map();
    for (const row of rows) {
      const list = byParent.get(row.parentId) ?? [];
      list.push(row);
      byParent.set(row.parentId, list);
    }
    const readable = new Map();
    const canRead = async (folderId) => {
      if (!readable.has(folderId))
        readable.set(
          folderId,
          (await folderAccess(tx, actor, state, folderId)) !== null,
        );
      return readable.get(folderId);
    };
    const productNode = (row, text, children) => {
      const profile = productOf(text);
      const order = ids(profile.children);
      const ranked = [...children].sort((a, b) => {
        const ia = order.indexOf(a.documentId),
          ib = order.indexOf(b.documentId);
        if (ia !== -1 || ib !== -1)
          return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
        return (
          naturalCompare(a.name, b.name) || a.folderId.localeCompare(b.folderId)
        );
      });
      return {
        folderId: row.folderId,
        documentId: row.product.documentId,
        name: str(profile.name) ?? row.product.title,
        slug: str(profile.slug),
        summary: str(profile.summary),
        iconDocumentId: wsDocumentId(profile.defaults?.icon),
        // DG-311: a `catalog/<vendor>/<entry>` icon (iconDocumentId null).
        iconCatalog: catalogIconReference(profile.defaults?.icon),
        catalog: str(profile.catalog),
        childCount: ranked.length,
        children: ranked,
        ...included(profile, include),
      };
    };
    // The nodes of the folders directly in `parentId`: `{ tree, products }`,
    // `tree` as the parent shows it when it is a group, `products` the
    // nearest product folders (what a product parent lists as children).
    const below = async (parentId) => {
      const tree = [],
        products = [];
      for (const row of byParent.get(parentId) ?? []) {
        if (!(await canRead(row.folderId))) continue;
        const text = nodeText(actor, row.product);
        const inner = await below(row.folderId);
        if (text !== undefined) {
          const node = productNode(row, text, inner.products);
          tree.push(node);
          products.push(node);
        } else {
          tree.push({
            folderId: row.folderId,
            name: row.name,
            group: true,
            children: inner.tree,
          });
          products.push(...inner.products);
        }
      }
      return { tree, products };
    };
    return (await below(rootId)).tree;
  }

  /** DG-314: the keys `include` names of a product file's `profile`. */
  function included(profile, include) {
    const out = {};
    if (include.includes("attributes"))
      out.attributes =
        profile.attributes && typeof profile.attributes === "object"
          ? profile.attributes
          : {};
    if (include.includes("gallery")) out.gallery = ids(profile.gallery);
    if (include.includes("defaults")) {
      const defaults = profile.defaults ?? {};
      out.defaults = {
        icon: wsDocumentId(defaults.icon),
        illustration: wsDocumentId(defaults.illustration),
        documentation: wsDocumentId(defaults.documentation),
        presentation: wsDocumentId(defaults.presentation),
      };
    }
    return out;
  }

  /** The number of product nodes in `tree` (groups not counted). */
  const productCount = (tree) =>
    tree.reduce(
      (sum, node) =>
        sum + (node.group ? 0 : 1) + productCount(node.children ?? []),
      0,
    );

  /**
   * `{ tree }` (contract §6 listProducts): the tree below Public › Products,
   * or below `rootFolderId` (a folder the caller may read), `depth` levels
   * deep (1 to 16, default 16). DG-314: `include` adds those keys of each
   * product (productTree), for at most PRODUCT_LIST_INCLUDE_MAX products
   * (more is `capacity-exceeded`). Reads only.
   */
  async function listProducts({
    actor,
    rootFolderId = null,
    depth = 16,
    include = [],
  }) {
    if (rootFolderId !== null) requireUuid(rootFolderId);
    if (!Number.isSafeInteger(depth) || depth < 1 || depth > 16)
      throw new StoreError("invalid-input");
    if (
      !Array.isArray(include) ||
      include.length > PRODUCT_LIST_INCLUDES.length ||
      new Set(include).size !== include.length ||
      !include.every((key) => PRODUCT_LIST_INCLUDES.includes(key))
    )
      throw new StoreError("invalid-input");
    return c.store
      .read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const rootId = rootFolderId ?? (await tx.products.publicHome());
        if (rootId === null)
          return validateManagedModel("ProductTree", { tree: [] });
        if (!(await folderAccess(tx, actor, state, rootId)))
          throw new StoreError("not-found");
        const tree = await productTree(
          tx,
          actor,
          state,
          rootId,
          depth,
          include,
        );
        if (include.length && productCount(tree) > PRODUCT_LIST_INCLUDE_MAX)
          throw new StoreError("capacity-exceeded");
        return validateManagedModel("ProductTree", { tree });
      })
      .catch((e) => {
        if (e?.code === "read-budget-exceeded")
          throw new StoreError("capacity-exceeded");
        throw e;
      });
  }

  /**
   * The nearest product folder above folder `folderId` the caller may read,
   * as a `ProductNode` without its children, or null.
   */
  async function parentProduct(tx, actor, state, folderId) {
    // DG-337 (set reads): the folder's ancestors in one statement and their
    // product files in one more, where the walk read each parent (its row
    // and its owners) and its product file one level at a time. The walk
    // ends at a parent that is missing or hidden, or at a fixed area folder
    // (a slot), at most 256 levels up; the nearest parent with a product
    // file decides.
    const chain = await tx.folders.ancestry(folderId, 256);
    if (chain[0]?.id !== folderId) return null;
    const above = [];
    for (let i = 1; i <= 256 && chain[i - 1].parentId; i++) {
      const folder = chain[i];
      if (folder?.id !== chain[i - 1].parentId || folder.slot != null) break;
      above.push(folder);
    }
    const files = above.length
      ? await tx.products.profilesOf(above.map((f) => f.id))
      : [];
    for (const folder of above) {
      const file = files.find((f) => f.folderId === folder.id);
      if (!file) continue;
      const text =
        file.visibility === "shared" || file.ownerId === actor.id
          ? file.text
          : undefined;
      if (
        text === undefined ||
        !(await folderAccess(tx, actor, state, folder.id))
      )
        return null;
      const profile = productOf(text);
      return {
        folderId: folder.id,
        documentId: file.documentId,
        name: str(profile.name) ?? file.title,
        slug: str(profile.slug),
        summary: str(profile.summary),
        iconDocumentId: wsDocumentId(profile.defaults?.icon),
        // DG-311: a `catalog/<vendor>/<entry>` icon (iconDocumentId null).
        iconCatalog: catalogIconReference(profile.defaults?.icon),
        catalog: str(profile.catalog),
        childCount: 0,
        children: [],
      };
    }
    return null;
  }

  /**
   * DG-338 (chips): the rows of every document a product page decides
   * (`wanted`: its defaults, its gallery and its sub-products' icons) from
   * one set read (`prefetchRecords`, then `documentRows`), so the page's
   * cost is fixed whatever the number of sub-products, icons or pictures;
   * documents its own facts load already read (its defaults, pinned by its
   * head) are not read again. Null without the set read (each is then read
   * on its own, `documentRow`).
   */
  async function productPageReads(tx, state, wanted) {
    const reads = documentSetReads(tx, state);
    if (!reads) return null;
    const list = [...new Set(wanted)];
    await prefetchRecords(state, reads, list);
    return documentRows(tx, reads, list);
  }

  /** `ProductResolved` of a product the caller may read (readProject). */
  async function resolveProduct(tx, actor, state, found) {
    const { d, r } = found;
    const profile = productOf(r.yaml);
    const defaults = profile.defaults ?? {};
    // DG-338 (chips): the sub-products first, so every document the page
    // decides is read in one set (`productPageReads`) before its decisions.
    const tree = await productTree(tx, actor, state, d.folderId, 16);
    const nearest = (list) =>
      list.flatMap((n) => (n.group ? nearest(n.children) : [n]));
    const order = ids(profile.children);
    const ranked = nearest(tree).sort((a, b) => {
      const ia = order.indexOf(a.documentId),
        ib = order.indexOf(b.documentId);
      if (ia !== -1 || ib !== -1)
        return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
      return (
        naturalCompare(a.name, b.name) || a.folderId.localeCompare(b.folderId)
      );
    });
    const rows = await productPageReads(tx, state, [
      ...["icon", "illustration", "documentation", "presentation"]
        .map((key) => wsDocumentId(defaults[key]))
        .filter(Boolean),
      ...ids(profile.gallery),
      ...ranked.map((n) => n.iconDocumentId).filter(Boolean),
    ]);
    const roles =
      profile.people && typeof profile.people === "object"
        ? profile.people
        : {};
    const names = await people(tx, [
      d.ownerId,
      ...Object.values(roles).flatMap((list) =>
        Array.isArray(list) ? list.map((p) => p?.subject ?? "") : [],
      ),
    ]);
    const one = async (ref) => {
      const id = wsDocumentId(ref);
      return id ? asset(tx, actor, state, id, false, rows) : null;
    };
    const gallery = [];
    for (const id of ids(profile.gallery))
      gallery.push(await asset(tx, actor, state, id, true, rows));
    const head = found.view === "head";
    const document = head
      ? projectAuthoringDocument({
          ...documentFields({ ...d, owner: names.get(d.ownerId) }, found.facts),
          ...(found.reader ? { canEdit: false } : {}),
        })
      : projectPublishedDocumentItem(publishedItem(found.p, found.facts));
    // DG-338: each sub-product the page lists names its icon's version, read
    // in one request (the nodes below them, which the page does not draw,
    // name none); their rows came in the page's set read.
    const children = await withIcons(tx, actor, state, ranked, rows);
    const value = {
      document,
      etag: head ? etagOf(d) : null,
      revisionId: r.id,
      publicationId: found.publicationId,
      product: {
        name: str(profile.name) ?? document.title,
        slug: str(profile.slug),
        summary: str(profile.summary),
        // DG-258 (RS-22 §6): the entry it binds, and whether that entry
        // draws its published icon.
        catalog: await catalogBindingOf(tx, {
          tenantId,
          documentId: d.id,
          text: r.yaml,
        }),
        // DG-311: `defaults.icon` naming a catalog entry (then
        // `defaults.icon` below is null: it is no document).
        iconCatalog: catalogIconReference(defaults.icon),
        defaults: {
          icon: await one(defaults.icon),
          illustration: await one(defaults.illustration),
          documentation: await one(defaults.documentation),
          presentation: await one(defaults.presentation),
        },
        gallery,
        children,
        parent: await parentProduct(tx, actor, state, d.folderId),
        people: Object.fromEntries(
          Object.entries(roles).map(([category, list]) => [
            category,
            (Array.isArray(list) ? list : [])
              .map((p) => names.get(p?.subject))
              .filter(Boolean),
          ]),
        ),
        attributes:
          profile.attributes && typeof profile.attributes === "object"
            ? profile.attributes
            : {},
      },
      diagnostics: Array.isArray(r.diagnostics) ? r.diagnostics : [],
    };
    return validateManagedModel("ProductResolved", value);
  }

  async function getProduct({ actor, documentId }) {
    requireUuid(documentId);
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // DG-338 (chips): the folder tree in one statement before any
      // decision, as the project page reads it, so the product's own
      // folders and every sub-product folder its tree decides answer from
      // it: no folder read per sub-product.
      await prefetchTree(tx, state);
      const value = await resolveProduct(
        tx,
        actor,
        state,
        await readProject(tx, actor, state, documentId, "product"),
      );
      return { value, etag: value.etag };
    });
  }

  /**
   * Creates a product (contract §5, §6): a product folder `name` in
   * `parentFolderId` with the caller as its only owner, and in it the
   * product file (`name`, `slug`, `summary` when given), in one
   * transaction. The parent is Public › Products or a folder below it (the
   * ordinary Public create rules: an administrator or a co-owner of the
   * parent or an ancestor below the slot), or the caller's own Personal
   * root or any folder below it (DG-297). A Public slug must be free.
   */
  async function createProduct({
    actor,
    input: request,
    requestId,
    revisionKind,
  }) {
    const input = validateRequest("CreateProduct", request);
    commandAudit(actor, "folder.create", requestId);
    const text = newProductText({
      name: input.name,
      slug: input.slug,
      summary: input.summary,
    });
    const handle = await content.prepareProjectFile({
      actor,
      parentFolderId: input.parentFolderId,
      title: input.name,
      text,
      requestId,
      kind: "product",
      ...(revisionKind === undefined ? {} : { revisionKind }),
    });
    return folders.createProjectFolder({
      actor,
      parentId: input.parentFolderId,
      name: input.name,
      requestId,
      async within(tx, { state, folder }) {
        const slots = await areaSlotsOf(tx, c, state, input.parentFolderId);
        const home = slots.find((slot) => slot !== null) ?? null;
        if (home === "public-products")
          await freeProjectSlug(tx, { kind: "product", text });
        else if (home === PERSONAL_ROOT_MARK) {
          const areaOwner = await tx.readModels.folders.personalArea({
            tenantId,
            id: input.parentFolderId,
            maxDepth: c.settings.limits.maxFolderDepth - 1,
          });
          if (areaOwner !== actor.id) throw new StoreError("product-placement");
        } else throw new StoreError("product-placement");
        const placed = await content.placeProjectFile(tx, {
          actor,
          handle,
          folderId: folder.id,
        });
        return { value: { document: placed.value }, etag: placed.etag };
      },
    });
  }

  /**
   * DG-259: the second write of a product created from a catalog entry
   * (product-from-catalog.mjs): the head of the product file gains
   * `catalog`, `defaults.icon` (`ws/<iconDocumentId>`, when there is one)
   * and `attributes.help` (when given), as one revision through the
   * ordinary save, so the save's checks (contract §3) run as for any edit.
   * The caller must author the head (else `forbidden`). Internal: no route
   * and no MCP tool reaches it.
   */
  async function completeProductFromCatalog({
    actor,
    documentId,
    input: { catalog, iconDocumentId, help },
    requestId,
  }) {
    requireUuid(documentId);
    if (iconDocumentId !== null) requireUuid(iconDocumentId);
    const head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await readProject(tx, actor, state, documentId, "product");
      if (found.view !== "head" || found.reader)
        throw new StoreError("forbidden");
      return found;
    });
    requireStoredBounds(head.r.yaml);
    const yaml = productFromCatalogText(head.r.yaml, {
      catalog,
      icon: iconDocumentId,
      help,
    });
    if (yaml === null) throw new StoreError("invalid-content");
    return content.save({
      actor,
      documentId,
      input: {
        expectedRevisionId: head.d.headRevisionId,
        yaml,
        schemaVersion: head.r.schemaVersion,
        summary: "From catalog entry",
      },
      ifMatch: etagOf(head.d),
      requestId,
    });
  }

  /**
   * DG-259: refuses `yaml` (a product file not yet written) when another
   * Public product binds the entry it names, by DG-258's own rule
   * (`product-catalog-bound`, product-catalog.mjs), so the create from a
   * catalog entry is refused before its first write rather than at its
   * third. Writes nothing. Internal: no route and no MCP tool reaches it.
   */
  async function checkCatalogBinding({ actor, yaml }) {
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await freeCatalogBinding(tx, c, actor, state, {
        kind: "product",
        text: yaml,
      });
    });
  }

  /**
   * One key-by-key edit of a product file (contract §6, DG-257): the head
   * of a product the caller may author (a reader of its publication only is
   * `forbidden`, someone who cannot read it `not-found`), its text changed
   * by `edit` through the preserving YAML path (comments and key order
   * kept), saved as one revision through the ordinary save, so the §2 and
   * §3 checks, `If-Match` and the audit are the save's own. A text the
   * server cannot edit in place (not a mapping, or the key of another
   * shape) is `invalid-input`, as for a project, and keeps its text; a
   * head past a YAML write bound (stored before DG-64) is `invalid-content`
   * with the bound's diagnostics, as its save would be (DG-443).
   * Answers the resolved product.
   *
   * DG-314 (`settles`, the attribute and catalog writes): an edit that
   * leaves the text as it is writes nothing (no revision, no audit) and
   * answers the product as it is, after the same `If-Match` check; and
   * `dryRun` checks everything a write checks before the save (`If-Match`,
   * the edit's own refusals, the catalog binding) and answers the product
   * as the edit would make it, writing nothing (its `etag` and
   * `diagnostics` stay the head's: the save's full checks run only on a
   * write).
   */
  async function editProduct({
    actor,
    documentId,
    edit,
    ifMatch,
    requestId,
    revisionKind,
    settles = false,
    dryRun = false,
  }) {
    if (![undefined, "edit", "mcp"].includes(revisionKind))
      throw new StoreError("invalid-input");
    if (typeof dryRun !== "boolean" || (dryRun && !settles))
      throw new StoreError("invalid-input");
    const head = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await readProject(tx, actor, state, documentId, "product");
      if (found.view !== "head" || found.reader)
        throw new StoreError("forbidden");
      return found;
    });
    // DG-443: a head past a YAML write bound is the 422 its save would give, with the bound's
    // diagnostics, before the edit reads it (the edits' own readers would answer a bare
    // invalid-input for it).
    requireStoredBounds(head.r.yaml);
    // After the authority read: a person chosen from the directory costs
    // directory work only for someone who may edit (setProductPeople).
    const yaml = await edit(head.r.yaml);
    if (typeof yaml !== "string") throw new StoreError("invalid-input");
    if (settles && (dryRun || yaml === head.r.yaml)) {
      tags.requireIfMatch({
        ifMatch,
        tenantId,
        kind: "document",
        id: documentId,
        lockedVersion: String(head.d.version),
      });
      if (yaml === head.r.yaml) return getProduct({ actor, documentId });
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await readProject(
          tx,
          actor,
          state,
          documentId,
          "product",
        );
        if (found.view !== "head" || found.reader)
          throw new StoreError("forbidden");
        if (String(found.d.version) !== String(head.d.version))
          throw new StoreError("precondition-failed");
        await freeCatalogBinding(tx, c, actor, state, {
          kind: "product",
          text: yaml,
          except: [
            found.d.id,
            found.d.publishedAs,
            found.d.lineage?.sourceDocumentId,
          ],
        });
        const value = await resolveProduct(tx, actor, state, {
          ...found,
          r: { ...found.r, yaml },
        });
        return { value, etag: value.etag };
      });
    }
    await content.save({
      actor,
      documentId,
      input: {
        expectedRevisionId: head.d.headRevisionId,
        yaml,
        schemaVersion: head.r.schemaVersion,
        summary: "",
      },
      ifMatch,
      requestId,
      ...(revisionKind === undefined ? {} : { revisionKind }),
    });
    return getProduct({ actor, documentId });
  }

  /**
   * `PUT …/defaults` (setProductDefault): one default slot set to a document,
   * or cleared with null; or (DG-311) `defaults.icon` set to a catalog entry
   * reference `catalog/<vendor>/<entry>`. The schema allows exactly one of
   * `documentId` and `catalog`, and `catalog` only for the icon; the save
   * checks that the entry exists (product-catalog.mjs catalogIconDiagnostic).
   */
  async function setProductDefault({ actor, documentId, input, ...rest }) {
    requireUuid(documentId);
    const request = validateRequest("SetProductDefault", input);
    const { kind } = request;
    if (typeof request.catalog === "string" && kind !== "icon")
      throw new StoreError("invalid-input");
    return editProduct({
      actor,
      documentId,
      edit: (text) =>
        typeof request.catalog === "string"
          ? productIconCatalogText(text, request.catalog)
          : productDefaultText(text, kind, request.documentId),
      ...rest,
    });
  }

  /**
   * `PUT …/people` (setProductPeople): one category's people in order; []
   * removes it. Each is an Atlas subject ID or a person chosen from the
   * directory (`OwnerSelection`, DG-257), which the folder services resolve
   * exactly as an owner assignment: an eligible person who never signed in
   * becomes a subject, one the directory refuses is `not-found`, another
   * tenant `invalid-input`. A person named twice is written once, where
   * first named. The save's own check still refuses an unknown subject ID.
   */
  async function setProductPeople({ actor, documentId, input, ...rest }) {
    requireUuid(documentId);
    const { category, subjects } = validateRequest("SetProductPeople", input);
    return editProduct({
      actor,
      documentId,
      edit: async (text) =>
        productPeopleText(text, category, await subjectsOf(actor, subjects)),
      ...rest,
    });
  }

  /**
   * `people` as Atlas subject IDs, in order and each once (the first kept):
   * a subject ID as written, an `OwnerSelection` resolved by the folder
   * services (`selectedSubjects`, the owner assignment's resolution).
   */
  async function subjectsOf(actor, people) {
    const chosen = people.filter((person) => typeof person !== "string");
    const resolved =
      chosen.length === 0
        ? []
        : await folders.selectedSubjects({ actor, selections: chosen });
    let next = 0;
    return [
      ...new Set(
        people.map((person) =>
          typeof person === "string" ? person : resolved[next++],
        ),
      ),
    ];
  }

  /**
   * `PUT …/children` and `PUT …/gallery` (setProductChildren,
   * setProductGallery): the list in order; [] removes the key. The gallery
   * holds at most 64 (contract §1), so a longer one is `invalid-input`
   * before any read.
   */
  async function setProductList(key, { actor, documentId, input, ...rest }) {
    requireUuid(documentId);
    const { documentIds } = validateRequest("SetProductDocuments", input);
    if (key === "gallery" && documentIds.length > 64)
      throw new StoreError("invalid-input");
    return editProduct({
      actor,
      documentId,
      edit: (text) => productListText(text, key, documentIds),
      ...rest,
    });
  }

  /**
   * `PUT …/attributes` (setProductAttributes, DG-314): the product's
   * `attributes` set to `input.attributes` (replace: keys not named are
   * removed, {} removes the key), or with `merge` only the named keys set
   * and those sent as null removed. Each problem is `invalid-content` with
   * its JSON Pointer (product-attributes.mjs); a value the file's own check
   * refuses after the edit (its 16,000 bytes) too. New keys follow the
   * existing ones; comments and key order stay. Unchanged writes nothing;
   * `dryRun` checks and answers without writing (editProduct).
   */
  async function setProductAttributes({ actor, documentId, input, ...rest }) {
    requireUuid(documentId);
    const {
      attributes,
      merge = false,
      dryRun = false,
    } = validateRequest("SetProductAttributes", input);
    return editProduct({
      actor,
      documentId,
      edit: (text) => {
        const current = productOf(text).attributes;
        const problems = attributeProblems(attributes, { merge, current });
        if (problems.length) throw contentProblems(problems);
        const next = productAttributesText(text, attributes, { merge });
        if (next === null) throw new StoreError("invalid-input");
        refuseNewProblems(text, next, ["attributes"]);
        return next;
      },
      settles: true,
      dryRun,
      ...rest,
    });
  }

  /**
   * `PUT …/catalog` (setProductCatalog, DG-314): the product's `catalog`
   * (the entry it binds, RS-22 §6) set to `catalog/<pack>/<entry>`, or
   * removed with null. The entry must exist in the Public catalog (else
   * `invalid-content` with `ref-missing` at `/catalog`, refused also for a
   * private product, whose save would only warn); a `catalog/lucide/` entry
   * is never one (`bad-ref`). An entry another Public product binds is the
   * save's `product-catalog-bound`. Unchanged writes nothing; `dryRun`
   * checks and answers without writing (editProduct).
   */
  async function setProductCatalog({ actor, documentId, input, ...rest }) {
    requireUuid(documentId);
    const { catalog, dryRun = false } = validateRequest(
      "SetProductCatalog",
      input,
    );
    if (catalog !== null) {
      const form = catalogFormProblem(catalog);
      if (form) throw contentProblems([form]);
    }
    return editProduct({
      actor,
      documentId,
      edit: async (text) => {
        if (catalog !== null && productOf(text).catalog !== catalog) {
          const exists = await c.store.read((tx) =>
            catalogEntryExists(tx, {
              tenantId,
              reference: catalog,
              shippedIcon,
            }),
          );
          if (!exists)
            throw contentProblems([
              {
                code: "ref-missing",
                path: "/catalog",
                message: `No Public catalog entry ${catalog}: name one product_catalog_set can bind (catalog/<pack>/<entry>).`,
              },
            ]);
        }
        const next = productCatalogText(text, catalog);
        if (next === null) throw new StoreError("invalid-input");
        refuseNewProblems(text, next, ["catalog"]);
        return next;
      },
      settles: true,
      dryRun,
      ...rest,
    });
  }

  const PRODUCT_EDIT_ARGS = Object.freeze([
    "actor",
    "documentId",
    "input",
    "ifMatch",
    "requestId",
    "revisionKind",
  ]);

  return Object.freeze({
    setProductDefault(args) {
      closedInput(args, PRODUCT_EDIT_ARGS);
      return setProductDefault(args);
    },
    setProductPeople(args) {
      closedInput(args, PRODUCT_EDIT_ARGS);
      return setProductPeople(args);
    },
    setProductChildren(args) {
      closedInput(args, PRODUCT_EDIT_ARGS);
      return setProductList("children", args);
    },
    setProductGallery(args) {
      closedInput(args, PRODUCT_EDIT_ARGS);
      return setProductList("gallery", args);
    },
    setProductAttributes(args) {
      closedInput(args, PRODUCT_EDIT_ARGS);
      return setProductAttributes(args);
    },
    setProductCatalog(args) {
      closedInput(args, PRODUCT_EDIT_ARGS);
      return setProductCatalog(args);
    },
    listProducts(args) {
      closedInput(args, ["actor", "rootFolderId", "depth", "include"]);
      return listProducts(args);
    },
    getProduct(args) {
      closedInput(args, ["actor", "documentId"]);
      return getProduct(args);
    },
    createProduct(args) {
      closedInput(args, ["actor", "input", "requestId", "revisionKind"]);
      return createProduct(args);
    },
    completeProductFromCatalog(args) {
      closedInput(args, ["actor", "documentId", "input", "requestId"]);
      return completeProductFromCatalog(args);
    },
    checkCatalogBinding(args) {
      closedInput(args, ["actor", "yaml"]);
      return checkCatalogBinding(args);
    },
    listProjects(args) {
      closedInput(args, ["actor", "filters", "position", "limit"]);
      return listProjects(args);
    },
    getProject(args) {
      closedInput(args, ["actor", "documentId"]);
      return getProject(args);
    },
    createProject(args) {
      closedInput(args, ["actor", "input", "requestId", "revisionKind"]);
      return createProject(args);
    },
    setProject(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "input",
        "ifMatch",
        "requestId",
        "revisionKind",
      ]);
      return setProject(args);
    },
    setProjectStage(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "input",
        "ifMatch",
        "requestId",
        "revisionKind",
      ]);
      return setProjectStage(args);
    },
    setProjectContributors(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "input",
        "ifMatch",
        "requestId",
        "revisionKind",
      ]);
      return setProjectContributors(args);
    },
    setProjectOwner(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "input",
        "ifMatch",
        "requestId",
        "revisionKind",
      ]);
      return setProjectOwner(args);
    },
    applyToProject(args) {
      closedInput(args, ["actor", "documentId", "input", "requestId"]);
      return applyToProject(args);
    },
    listApplications(args) {
      closedInput(args, ["actor", "documentId", "status"]);
      return listApplications(args);
    },
    decideApplication(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "applicationId",
        "input",
        "requestId",
        "revisionKind",
      ]);
      return decideApplication(args);
    },
    followProject(args) {
      closedInput(args, ["actor", "documentId"]);
      return setFollow({ ...args, follow: true });
    },
    unfollowProject(args) {
      closedInput(args, ["actor", "documentId"]);
      return setFollow({ ...args, follow: false });
    },
    addProjectRelease(args) {
      closedInput(args, ["actor", "documentId", "input", "requestId"]);
      return addProjectRelease(args);
    },
  });
}
