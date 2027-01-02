import { TransportError } from "../routes/transport.mjs";
import { copyError, COPY_BODY_BYTES } from "../routes/copies.mjs";
import { StoreError } from "../store-errors.mjs";
import { ToolArgumentError } from "./errors.mjs";
import { contractField, uuid } from "./schemas.mjs";
import { addToDescription } from "./tool-reference.mjs";

/**
 * DG-315 (owner decisions 2026-11-05): Public is what readers see, and an
 * owner's save there is published at once. So no MCP write changes a
 * document in Public unless the caller asks for it with `editLive: true`,
 * after the person confirmed: every signed-in person sees it immediately.
 *
 * - A save (diagram_write, document_write, template_fields with values,
 *   compose_*, the story facade's verb write) of a Public document without editLive saves into the caller's
 *   private Personal copy of it instead: the caller's own live copy of that
 *   document whose head is based on its current publication, else a new copy
 *   of that publication (the content services' copy, as POST /api/v1/copies).
 *   Public is unchanged; the result says where it went and how to suggest it
 *   back (proposal_submit).
 * - A create in a Public folder without editLive creates in the caller's
 *   Personal top instead and names the proposal into that folder.
 * - A chart that belongs to a Public document (DG-574) has no copy of its own
 *   either: without editLive its save is refused, and the advice is to copy
 *   the document and give that copy a chart of its own.
 * - Every other change of a Public document or folder (rename, trash, move,
 *   history restore, product and project edits, a picture in a Public
 *   folder) has no copy: without editLive it is refused before any write.
 * - With editLive, a person who may not author the Public document (a
 *   reader) is refused; for a folder target the service decides, and its
 *   refusal is reported the same way.
 *
 * Nothing here decides permission: where a document sits and whether this
 * person may author it come from the same reads the read tools make
 * (`reads.getDocument` answers only an author; a reader of Public gets its
 * publication from `proposals.getPublishedDocument`), and every write is the
 * tool's own, through its route adapter, as this person.
 */

export const PUBLIC_EDIT_REASONS = Object.freeze({
  required: "public-live-edit-required",
  refused: "public-live-edit-refused",
  unpublished: "public-unpublished",
  dryRun: "public-copy-dry-run",
});

/** Area slots of the Public tree (Folder.slot); any other slot is not Public. */
const PUBLIC_SLOT = /^public-/;
/** The most folders walked up from one folder (deeper than any area allows). */
const FOLDER_WALK_MAX = 32;
/** The most own copies of one document examined for reuse. */
const REUSE_CANDIDATES = 5;

const CONFIRM =
  "Ask the person first: everyone signed in sees a live change immediately. Only after their yes, retry with editLive: true.";
const SUGGEST =
  "To suggest a change instead, make your own copy with document_copy, change it, and propose it with proposal_submit.";

const REFUSALS = Object.freeze({
  required: [
    409,
    "conflict",
    "This changes Public, which every signed-in person sees at once; it needs editLive: true.",
    `${CONFIRM} ${SUGGEST}`,
  ],
  refused: [
    403,
    "forbidden",
    "Only an owner, co-owner or administrator of this Public folder may change it live.",
    "Drop editLive: the change is then saved in your own Personal copy, and proposal_submit suggests it back.",
  ],
  // DG-574: reason `required`, with the way to suggest the change.
  owned: [
    409,
    "conflict",
    "This chart belongs to a document in Public and has no Personal copy of its own; changing it needs editLive: true.",
    `${CONFIRM} To suggest a change instead: copy the document, story or whiteboard it belongs to with document_copy, make a local copy of this chart in that copy (chart, verb local-copy), change it, name it in the copy's text in place of this chart, and propose the copy with proposal_submit.`,
  ],
  unpublished: [
    409,
    "conflict",
    "This Public document has no publication to copy.",
    CONFIRM,
  ],
  dryRun: [
    409,
    "conflict",
    "A dry run of a change to a Public document cannot make your Personal copy.",
    "Save without dryRun (it goes to your Personal copy; Public stays unchanged), or make the copy with document_copy and check the change against it.",
  ],
});

/** A refusal of this module: its HTTP twin, its reason and its advice. */
class PublicEditRefusal extends Error {
  constructor(kind) {
    const [status, code, message, hint] = REFUSALS[kind];
    super(message);
    this.name = "PublicEditRefusal";
    this.transport = new TransportError(status, code, message);
    this.reason = PUBLIC_EDIT_REASONS[kind] ?? PUBLIC_EDIT_REASONS.required;
    this.hint = hint;
  }
}

const notFound = (error) =>
  (error?.name === "StoreError" || error?.name === "ManagedReadError") &&
  error.code === "not-found";
const refusedCode = (error) =>
  (error?.name === "StoreError" ||
    error?.name === "ManagedReadError" ||
    error?.name === "TransportError") &&
  ["not-found", "forbidden"].includes(error.code);
/** An entity tag or a bare id, without the quotes of an HTTP entity tag. */
const unquoted = (value) =>
  typeof value === "string" ? value.replace(/^(?:W\/)?"|"$/g, "") : value;

/** The saves that go to a Personal copy (template_fields only with values). */
const SAVE_TOOLS = new Set([
  "diagram_write",
  "document_write",
  "template_fields",
  "compose_set",
  "compose_add_nodes",
  "compose_add_flows",
]);
/** The creates that go to the Personal top, by their folder argument. */
const CREATE_TOOLS = Object.freeze({
  diagram_create: "folderId",
  document_create: "folderId",
  component_create: "folderId",
});
/**
 * DG-227: the facades whose verbs are guarded, per verb: a save goes to the
 * Personal copy like document_write, a create in Public to the Personal top
 * like document_create. A check (`checkOnly`) is redirected like a create, but
 * nothing is created, so no proposal_submit follows; without its folder the
 * verb is told (`personalTop`) to check at the Personal top. A `live` verb
 * (DG-335 E3) has no copy: like LIVE_TOOLS, in Public only with editLive, by
 * an author. A create with a `within` argument (DG-574: a chart made in a
 * document) is such a change of that document. A facade carries editLive and its Public sentences in its own
 * schema and verb summaries; its other verbs run unguarded.
 */
const FACADE_VERBS = Object.freeze({
  // DG-533: a board save or create in Public, as a story's.
  // DG-541: what a restore brings back is in this board's own history, which a
  // Personal copy does not have: a change with no copy.
  whiteboard: Object.freeze({
    write: { kind: "save" },
    create: { kind: "create", field: "folderId" },
    restore: { kind: "live", documents: (args) => [args.documentId] },
  }),
  // DG-554: a chart save or create in Public, as a board's. DG-574: a chart
  // made in a Public document, or moved out of it, is a change with no copy.
  chart: Object.freeze({
    write: { kind: "save" },
    create: { kind: "create", field: "folderId", within: "parentDocumentId" },
    "local-copy": {
      kind: "live",
      documents: (args) => [args.parentDocumentId],
    },
    "move-to-library": {
      kind: "live",
      documents: (args) => [args.documentId],
    },
  }),
  // DG-583: a table's column change (verb define) saves its definition, and
  // a table's rows live beside its own definition, which a Personal copy
  // does not carry: in Public only with editLive. The facade's precheck
  // turns a title into the table's ID first.
  table: Object.freeze({
    define: { kind: "live", documents: (args) => [args.table] },
  }),
  // DG-587: a workbook owns its tables and their rows, which a Personal copy
  // does not carry: a change in Public only with editLive.
  workbook: Object.freeze({
    create: { kind: "create", field: "folderId" },
    "add-table": { kind: "live", documents: (args) => [args.workbook] },
    "rename-table": { kind: "live", documents: (args) => [args.table] },
    "detach-table": { kind: "live", documents: (args) => [args.table] },
    "remove-table": { kind: "live", documents: (args) => [args.table] },
    set: { kind: "live", documents: (args) => [args.workbook] },
    "set-list": { kind: "live", documents: (args) => [args.workbook] },
  }),
  // DG-592: the workbook of an import is made in the folder the import names
  // and has no Personal copy to go to: in Public only with editLive.
  spreadsheet: Object.freeze({
    commit: { kind: "live", folders: (args) => [args.folderId] },
  }),
  story: Object.freeze({
    write: { kind: "save" },
    create: { kind: "create", field: "folderId" },
    "from-document": { kind: "create", field: "folderId" },
    // Verb validate's folder check (a story create's dry run) follows the same
    // redirect and editLive, so it checks the create verb create would make.
    validate: { kind: "create", field: "folderId", checkOnly: true },
    // DG-335 E3: a brand template imported into a Public folder goes to the
    // Personal top like a story create, and next is its proposal_submit.
    "import-template": { kind: "create", field: "folderId" },
  }),
  // DG-335 E3: the facade verbs whose older twin tools are live-guarded
  // (image_create, project_set, product_create): in Public only with editLive.
  // upload and stage change the document's Media (stage also its version and
  // etag), and a picture has no Personal copy, like document_block_put.
  // DG-452: so does every other verb that changes the Media (a picture's name
  // or folder, its deletion, and the Media folders), by the document it is of.
  media: Object.freeze({
    upload: { kind: "live", documents: (args) => [args.documentId] },
    stage: { kind: "live", documents: (args) => [args.documentId] },
    "update-item": { kind: "live", documents: (args) => [args.documentId] },
    "delete-item": { kind: "live", documents: (args) => [args.documentId] },
    "create-folder": { kind: "live", documents: (args) => [args.documentId] },
    "update-folder": { kind: "live", documents: (args) => [args.documentId] },
    "delete-folder": { kind: "live", documents: (args) => [args.documentId] },
    promote: { kind: "live", folders: (args) => [args.folderId] },
  }),
  project: Object.freeze({
    "set-contributors": {
      kind: "live",
      documents: (args) => [args.documentId],
    },
    "set-owner": { kind: "live", documents: (args) => [args.documentId] },
  }),
  product: Object.freeze({
    "from-catalog": { kind: "live", folders: (args) => [args.parentFolderId] },
  }),
});
/** The guarded verbs of each facade (docs and tests). */
export const PUBLIC_GUARDED_VERBS = Object.freeze(
  Object.fromEntries(
    Object.entries(FACADE_VERBS).map(([name, verbs]) => [
      name,
      Object.freeze(Object.keys(verbs)),
    ]),
  ),
);
const byDocument = (name) => ({ documents: (args) => [args[name]] });
const byFolder = (name) => ({ folders: (args) => [args[name]] });
/** The changes with no copy: allowed in Public only with editLive. */
const LIVE_TOOLS = Object.freeze({
  diagram_rename: byDocument("documentId"),
  // DG-588: its publisher takes a table back without reading the Public head,
  // so the delete service, which knows the publisher, decides.
  diagram_trash: { ...byDocument("documentId"), serviceDecides: true },
  history_restore: byDocument("documentId"),
  component_link: byDocument("documentId"),
  component_replace: {
    documents: (args) =>
      Array.isArray(args.documents)
        ? args.documents.map((item) => item?.documentId)
        : [],
  },
  diagram_move: {
    when: (args) => args.step === "commit",
    documents: (args) =>
      args.resourceType === "document" ? [args.resourceId] : [],
    folders: (args) => [
      args.destinationFolderId,
      ...(args.resourceType === "folder" ? [args.resourceId] : []),
    ],
  },
  image_create: byFolder("folderId"),
  product_create: byFolder("parentFolderId"),
  project_create: byFolder("parentFolderId"),
  product_set_default: byDocument("documentId"),
  product_people_set: byDocument("documentId"),
  product_children_set: byDocument("documentId"),
  product_gallery_set: byDocument("documentId"),
  product_attributes_set: byDocument("documentId"),
  product_catalog_set: byDocument("documentId"),
  project_set: byDocument("documentId"),
  project_stage_set: byDocument("documentId"),
  project_release_add: byDocument("documentId"),
  // DG-165: a block change has no Personal copy; the document's next save
  // shows it to its readers.
  document_block_put: byDocument("documentId"),
  document_block_delete: byDocument("documentId"),
});

/** The names of every tool this module guards (docs and tests). */
export const PUBLIC_GUARDED_TOOLS = Object.freeze([
  ...SAVE_TOOLS,
  ...Object.keys(CREATE_TOOLS),
  ...Object.keys(LIVE_TOOLS),
]);

/**
 * DG-414: a block change has no Personal copy and publishes nothing: readers
 * see it when the document's text is next saved and published. These tools
 * get their own editLive text and 403 hint.
 */
const BLOCK_TOOLS = new Set(["document_block_put", "document_block_delete"]);
const BLOCK_REFUSED_HINT =
  "Only an owner, co-owner or administrator of the folder may change this block in Public. A block has no Personal copy: without editLive the change is refused; to suggest a change, work in your own copy of the document (document_copy) and propose it with proposal_submit.";

export const EDIT_LIVE = Object.freeze({
  save: "true: change the Public document itself, live: every signed-in person sees it at once. Only an owner, co-owner or administrator of its folder, and only after the person confirmed. Default false: the change is saved in your own Personal copy and Public stays unchanged; etag and expectedRevisionId stay those you read (diagram_read/document_read, or the publication's: etag \"<publicationId>\" and its revisionId); the result's etag and revision are the copy's (savedTo), and next is the proposal_submit that suggests it back.",
  create:
    "true: create directly in a Public folder, live: every signed-in person sees it at once. Only an owner, co-owner or administrator of that folder, and only after the person confirmed. Default false: a create in a Public folder goes to the top of your Personal area instead, and next is the proposal_submit into that folder.",
  check:
    "true: check the create directly in the Public folder, as story with verb create and editLive: true would make it (that create is only for an owner, co-owner or administrator of the folder, and only after the person confirmed). Default false: with a Public folder this checks the create at the top of your Personal area, where verb create without editLive puts it. Nothing is written either way.",
  block:
    "true: change this block of a Public document. Only an owner, co-owner or administrator of its folder, and only after the person confirmed. This changes the block only: readers of the document see it when its text is next saved and published, not at once. Default false: a change in Public is refused (conflict, reason public-live-edit-required) and nothing is written; a block has no Personal copy.",
  live: "true: make this change in Public, live: every signed-in person sees it at once. Only an owner, co-owner or administrator, and only after the person confirmed. Default false: a change in Public is refused (conflict, reason public-live-edit-required) and nothing is written.",
});
export const PUBLIC_DESCRIBED = Object.freeze({
  block:
    " A change in Public needs editLive: true, only after the person confirmed (see editLive); the block itself changes, and readers see it when the document's text is next saved and published.",
  save: " In Public this saves into your own Personal copy unless editLive: true (see editLive).",
  create:
    " In a Public folder this creates in your Personal area unless editLive: true (see editLive).",
  check:
    " With a Public folderId this checks the create in your Personal area unless editLive: true (see editLive).",
  live: " A change in Public needs editLive: true, only after the person confirmed (see editLive).",
});

/**
 * The guard over the route adapters the tools already hold:
 * - `reads`, `proposals`: where a document or folder sits and who may
 *   author it, read as the person.
 * - `copies` (routes/copies.mjs copyAdapter; optional): the private copy.
 *   Without it a save to Public without editLive is refused, never live.
 * - `listMine(actor)`: the person's private documents (bounded), for reuse.
 * - `addresses(documentId, kind)`: the web app addresses of tools.mjs.
 */
export function publicEditing({
  reads,
  proposals,
  copies,
  listMine,
  addresses = () => ({}),
}) {
  const canRead =
    typeof reads?.getDocument === "function" &&
    typeof reads?.getFolder === "function";
  const canReadPublished =
    typeof proposals?.getPublishedDocument === "function";
  const canCopy = typeof copies?.createCopy === "function";

  /** Whether `folderId` lies in Public (its own or an ancestor's slot), as this person reads it. */
  async function folderInPublic(actor, folderId, memo) {
    if (!canRead || typeof folderId !== "string") return false;
    if (memo.has(folderId)) return memo.get(folderId);
    let id = folderId;
    let inPublic = false;
    for (let depth = 0; typeof id === "string" && depth < FOLDER_WALK_MAX;) {
      if (memo.has(id)) {
        inPublic = memo.get(id);
        break;
      }
      let folder;
      try {
        folder = (await reads.getFolder({ actor, folderId: id }))?.value;
      } catch (error) {
        // A folder this person cannot read: the tool's own call answers.
        if (notFound(error)) break;
        throw error;
      }
      if (typeof folder?.slot === "string") {
        inPublic = PUBLIC_SLOT.test(folder.slot);
        break;
      }
      id = folder?.parentId ?? null;
      depth += 1;
    }
    memo.set(folderId, inPublic);
    return inPublic;
  }

  /**
   * A live shared document in Public as this person may change it: its head
   * (`author`) or only its current publication (a reader); null elsewhere,
   * for a private document, or when this person cannot read it at all (the
   * tool's own call then answers not-found).
   */
  async function publicDocument(actor, documentId, memo) {
    if (!canRead || typeof documentId !== "string") return null;
    let head;
    try {
      head = await reads.getDocument({ actor, documentId });
    } catch (error) {
      if (!notFound(error)) throw error;
    }
    if (head) {
      const d = head.value;
      if (d?.visibility !== "shared" || d.deletedAt) return null;
      if (!(await folderInPublic(actor, d.folderId, memo))) return null;
      return {
        documentId,
        title: d.title,
        kind: d.kind,
        owned: typeof d.parentDocumentId === "string",
        author: d.canEdit !== false,
        etag: head.etag,
        headRevisionId: d.headRevisionId,
        publicationId: d.publicationId ?? null,
      };
    }
    if (!canReadPublished) return null;
    let published;
    try {
      published = await proposals.getPublishedDocument({ actor, documentId });
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
    const d = published?.document;
    if (!d || !(await folderInPublic(actor, d.folderId, memo))) return null;
    return {
      documentId,
      title: d.title,
      kind: d.kind,
      owned: typeof d.parentDocumentId === "string",
      author: false,
      publicationId: published.publication?.id ?? null,
      publicationRevisionId: published.publication?.revisionId,
    };
  }

  /** The current publication's revision of an author's Public document. */
  async function withPublication(actor, place) {
    if (place.publicationRevisionId !== undefined || !place.publicationId)
      return place;
    const published = await proposals.getPublishedDocument({
      actor,
      documentId: place.documentId,
    });
    return {
      ...place,
      publicationId: published.publication.id,
      publicationRevisionId: published.publication.revisionId,
    };
  }

  /**
   * The copy path's precondition: the caller's etag and expectedRevisionId
   * still describe the Public document, either as its author read it (etag
   * and head revision) or as anyone reads its current publication (the
   * publicationId as etag, in quotes as the schema asks, and the publication's
   * revisionId). Stale: the codes of an ordinary save.
   */
  function requireBasis(place, args) {
    const asHead =
      place.author &&
      args.etag === place.etag &&
      args.expectedRevisionId === place.headRevisionId;
    const asPublication =
      unquoted(args.etag) === place.publicationId &&
      args.expectedRevisionId === place.publicationRevisionId;
    if (asHead || asPublication) return;
    const knownRevision =
      args.expectedRevisionId === place.publicationRevisionId ||
      (place.author && args.expectedRevisionId === place.headRevisionId);
    throw new StoreError(knownRevision ? "precondition-failed" : "conflict");
  }

  /**
   * The person's own live private copy of the Public document whose head is
   * based on its current publication (newest first), or undefined.
   */
  async function reusableCopy(actor, place) {
    if (typeof listMine !== "function") return undefined;
    const candidates = (await listMine(actor))
      .filter(
        (d) =>
          d?.lineage?.sourceDocumentId === place.documentId && !d.deletedAt,
      )
      .sort((a, b) =>
        String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")),
      )
      .slice(0, REUSE_CANDIDATES);
    for (const candidate of candidates) {
      let head;
      try {
        head = await reads.getDocument({ actor, documentId: candidate.id });
      } catch (error) {
        if (notFound(error)) continue;
        throw error;
      }
      const revision = await reads.getRevision({
        actor,
        documentId: candidate.id,
        revisionId: head.value.headRevisionId,
      });
      if (revision?.reviewBasePublicationId === place.publicationId)
        return { document: head.value, etag: head.etag };
    }
    return undefined;
  }

  /** A new private copy of the current publication, at the Personal top. */
  async function newCopy(actor, place, requestId) {
    const { value } = await copies
      .createCopy({
        actor,
        input: { sourcePublicationId: place.publicationId },
        requestId,
      })
      .catch((error) => {
        // DG-574: a publication does not name the document a chart belongs to.
        throw error?.name === "StoreError" && error.code === "owned-by-parent"
          ? new PublicEditRefusal("owned")
          : error;
      });
    const head = await reads.getDocument({ actor, documentId: value.id });
    return { document: head.value, etag: head.etag };
  }

  /** What a save into the copy adds to the tool's result. */
  function copied(place, copy, reused, result) {
    const revisionId = result?.revision?.id ?? result?.revisionId;
    return {
      live: false,
      savedTo: {
        documentId: copy.document.id,
        title: copy.document.title,
        folderId: copy.document.folderId,
        ...addresses(copy.document.id, copy.document.kind),
      },
      copiedFrom: {
        documentId: place.documentId,
        title: place.title,
        publicationId: place.publicationId,
      },
      reusedCopy: reused,
      next: {
        tool: "proposal_submit",
        targetDocumentId: place.documentId,
        submittedDocumentId: copy.document.id,
        ...(revisionId ? { submittedRevisionId: revisionId } : {}),
        expectedPublicationId: place.publicationId,
      },
      message: `Public is unchanged: this was saved in your own copy "${copy.document.title}" in your Personal area. Keep editing that copy (savedTo.documentId with this etag); to suggest it for Public, call proposal_submit with next. A co-owner of the Public folder approves it.`,
    };
  }

  /** The save of a Public document, live or into the person's copy. */
  async function guardedSave(tool, run, context, memo) {
    const { actor, args, requestId, state } = context;
    let place = await publicDocument(actor, args.documentId, memo);
    if (!place) return run(context);
    if (args.editLive === true) {
      if (!place.author) throw new PublicEditRefusal("refused");
      const result = await run(context);
      return args.dryRun === true ? result : { ...result, live: true };
    }
    if (place.owned) {
      // An author's dry run writes nothing, so it checks the chart itself.
      if (args.dryRun === true && place.author) return run(context);
      throw new PublicEditRefusal("owned");
    }
    if (!place.publicationId) throw new PublicEditRefusal("unpublished");
    place = await withPublication(actor, place);
    requireBasis(place, args);
    let copy = await reusableCopy(actor, place);
    const reused = copy !== undefined;
    if (args.dryRun === true && !reused) {
      // An author's dry run of the Public document writes nothing either.
      if (place.author) return run(context);
      throw new PublicEditRefusal("dryRun");
    }
    if (!copy) {
      if (!canCopy) throw new PublicEditRefusal("required");
      copy = await newCopy(actor, place, requestId);
    }
    state.publicCopy = { copiedTo: copy.document.id };
    const { editLive: _editLive, ...rest } = args;
    const result = await run({
      ...context,
      args: {
        ...rest,
        documentId: copy.document.id,
        etag: copy.etag,
        expectedRevisionId: copy.document.headRevisionId,
        ...(Object.hasOwn(
          tool.inputSchema.properties,
          "reviewBasePublicationId",
        )
          ? { reviewBasePublicationId: place.publicationId }
          : {}),
      },
    });
    return { ...result, ...copied(place, copy, reused, result) };
  }

  /** A create in a Public folder, live or at the person's Personal top. */
  async function guardedCreate(field, run, context, memo, checkOnly) {
    const { actor, args } = context;
    const folderId = args[field];
    if (!(await folderInPublic(actor, folderId, memo))) return run(context);
    if (args.editLive === true) return liveRun(run, context);
    const { [field]: _folder, editLive: _editLive, ...rest } = args;
    const result = await run({
      ...context,
      args: rest,
      ...(checkOnly ? { personalTop: true } : {}),
    });
    if (checkOnly || result?.dryRun === true) return { ...result, live: false };
    const id = result?.document?.id ?? result?.documentId;
    const head = result?.document?.headRevisionId ?? result?.headRevisionId;
    return {
      ...result,
      live: false,
      createdIn: "personal",
      requestedFolderId: folderId,
      next: {
        tool: "proposal_submit",
        targetFolderId: folderId,
        ...(id ? { submittedDocumentId: id } : {}),
        ...(head ? { submittedRevisionId: head } : {}),
        expectedPublicationId: null,
      },
      message:
        "Public is unchanged: this was created at the top of your Personal area, not in the Public folder. To suggest it for that folder, call proposal_submit with next. A co-owner of the folder approves it.",
    };
  }

  /** A live change of a folder in Public: a service refusal is reported as one. */
  async function liveRun(run, context) {
    try {
      return { ...(await run(context)), live: true };
    } catch (error) {
      if (refusedCode(error)) throw new PublicEditRefusal("refused");
      throw error;
    }
  }

  /** A change with no copy: in Public only with editLive, by an author. */
  async function guardedLive(spec, run, context, memo) {
    const { actor, args } = context;
    if (args.dryRun === true || (spec.when && !spec.when(args)))
      return run(context);
    let documentInPublic = false;
    for (const documentId of spec.documents?.(args) ?? []) {
      const place = await publicDocument(actor, documentId, memo);
      if (!place) continue;
      if (args.editLive !== true) throw new PublicEditRefusal("required");
      if (!place.author) {
        if (spec.serviceDecides) return liveRun(run, context);
        throw new PublicEditRefusal("refused");
      }
      documentInPublic = true;
    }
    let folderInPublicArea = false;
    for (const folderId of spec.folders?.(args) ?? [])
      if (await folderInPublic(actor, folderId, memo)) {
        if (args.editLive !== true) throw new PublicEditRefusal("required");
        folderInPublicArea = true;
      }
    if (folderInPublicArea) return liveRun(run, context);
    if (!documentInPublic) return run(context);
    return { ...(await run(context)), live: true };
  }

  /**
   * DG-227: one guarded facade: the chosen verb's save or create is guarded,
   * every other verb runs as it is. Its schema and description are its own.
   */
  function guardFacade(tool) {
    const { run, mapError, mapErrorFor, errorExtra } = tool;
    const verbs = FACADE_VERBS[tool.name];
    const refused = (map) => (error) =>
      error instanceof PublicEditRefusal ? error.transport : map(error);
    return {
      ...tool,
      mapError: refused(mapError),
      mapErrorFor: (state) => refused(mapErrorFor?.(state) ?? mapError),
      errorExtra: (state) => ({
        ...(errorExtra?.(state) ?? {}),
        ...(state.publicCopy ?? {}),
        ...(state.publicEdit ?? {}),
      }),
      run: async (context) => {
        const memo = new Map();
        // A refusal before the facade runs is mapped as the verb's own.
        context.state.verb = context.args?.verb;
        // The facade's own argument checks that need no read come first.
        await tool.precheck?.(context);
        const spec = Object.hasOwn(verbs, context.args?.verb)
          ? verbs[context.args.verb]
          : undefined;
        try {
          if (!spec) return await run(context);
          if (spec.kind === "save")
            return await guardedSave(tool, run, context, memo);
          if (spec.kind === "live")
            return await guardedLive(spec, run, context, memo);
          if (spec.within && context.args[spec.within] !== undefined)
            return await guardedLive(
              byDocument(spec.within),
              run,
              context,
              memo,
            );
          return await guardedCreate(
            spec.field,
            run,
            context,
            memo,
            spec.checkOnly === true,
          );
        } catch (error) {
          if (error instanceof PublicEditRefusal)
            context.state.publicEdit = {
              reason: error.reason,
              hint: error.hint,
            };
          throw error;
        }
      },
    };
  }

  /** One guarded tool: editLive in its schema and description, its run and errors wrapped. */
  function guard(tool) {
    if (Object.hasOwn(FACADE_VERBS, tool.name)) return guardFacade(tool);
    const kind = SAVE_TOOLS.has(tool.name)
      ? "save"
      : Object.hasOwn(CREATE_TOOLS, tool.name)
        ? "create"
        : Object.hasOwn(LIVE_TOOLS, tool.name)
          ? "live"
          : undefined;
    if (!kind) return tool;
    const text = BLOCK_TOOLS.has(tool.name) ? "block" : kind;
    const { run, mapError, errorExtra } = tool;
    return {
      ...tool,
      description: addToDescription(tool, PUBLIC_DESCRIBED[text]),
      inputSchema: {
        ...tool.inputSchema,
        properties: {
          ...tool.inputSchema.properties,
          editLive: { type: "boolean", description: EDIT_LIVE[text] },
        },
      },
      mapError: (error) =>
        error instanceof PublicEditRefusal ? error.transport : mapError(error),
      errorExtra: (state) => ({
        ...(errorExtra?.(state) ?? {}),
        ...(state.publicCopy ?? {}),
        ...(state.publicEdit ?? {}),
      }),
      run: async (context) => {
        const memo = new Map();
        // The tool's own argument checks that need no read come first.
        await tool.precheck?.(context);
        try {
          if (kind === "save")
            return tool.name === "template_fields" &&
              context.args.values === undefined
              ? await run(context)
              : await guardedSave(tool, run, context, memo);
          if (kind === "create")
            return await guardedCreate(
              CREATE_TOOLS[tool.name],
              run,
              context,
              memo,
              false,
            );
          return await guardedLive(LIVE_TOOLS[tool.name], run, context, memo);
        } catch (error) {
          if (error instanceof PublicEditRefusal)
            context.state.publicEdit = {
              reason: error.reason,
              hint:
                BLOCK_TOOLS.has(tool.name) &&
                error.reason === PUBLIC_EDIT_REASONS.refused
                  ? BLOCK_REFUSED_HINT
                  : error.hint,
            };
          throw error;
        }
      },
    };
  }

  /**
   * document_copy: a private copy of a publication this person may read.
   * Offered with the copy adapter, as every optional tool is with its own
   * (reads and proposals are required adapters of the endpoint).
   */
  function copyTool({ tool, envelope }) {
    if (copies === undefined || copies === null) return [];
    return [
      tool({
        name: "document_copy",
        whenNot: "editing the original; use proposal_submit after a copy.",
        errors: [
          "invalid-request",
          "not-found",
          "forbidden",
          "validation-failed",
          "conflict",
          "session-read-only",
          "rows-not-at-publication",
          "rows-copy-not-allowed",
        ],
        result:
          "`{document, etag, copiedFrom: {documentId, title, publicationId, revisionId}, next: {tool, targetDocumentId, submittedDocumentId, expectedPublicationId}, viewUrl?, canvasUrl?}`",
        operation:
          "`getPublishedDocument`, then `createPrivateCopy` (`POST /api/v1/copies`), then `getDocument`",
        example: { documentId: "00000000-0000-4000-8000-000000000002" },
        title: "Copy into Personal",
        description:
          'Copy the current publication of a document you may read (any Public document, or a published one shared with you) into your own Personal area, as a private document only you see, linked to its source: the way to change a Public document without changing it live. folderId is a folder of your own Personal area (default its top); title defaults to "<title> (copy)". Returns the copy (document, its etag), copiedFrom and next: change the copy with the write tool of its kind (diagram_write, document_write, or chart or whiteboard verb write; its etag and headRevisionId; keep reviewBasePublicationId = copiedFrom.publicationId), then call proposal_submit with targetDocumentId = copiedFrom.documentId, submittedDocumentId = the copy, the revision you saved and expectedPublicationId = copiedFrom.publicationId. A document without a publication, or one you cannot read, is not-found. Not idempotent: each call makes a new copy.',
        kind: "write",
        maxBodyBytes: envelope(COPY_BODY_BYTES),
        mapError: copyError,
        properties: {
          documentId: uuid("The document to copy (its current publication)."),
          folderId: uuid(
            "A folder of your own Personal area; omitted, its top.",
          ),
          title: contractField("CreateCopy", "title", {
            description: 'The copy\'s title (default "<title> (copy)").',
          }),
          // DG-584: a table's copy holds its rows or none.
          rows: {
            enum: ["with", "empty"],
            description:
              "A table's copy only, then required: with its rows, or empty.",
          },
        },
        required: ["documentId"],
        run: async ({ actor, args, requestId }) => {
          const { document: source, publication } =
            await proposals.getPublishedDocument({
              actor,
              documentId: args.documentId,
            });
          // DG-584: after the read, so a person who may not read it gets
          // not-found whatever rows says.
          if (source?.kind === "table" && args.rows === undefined)
            throw new ToolArgumentError([
              'rows: required for a table: "with" copies its rows, "empty" none.',
            ]);
          if (source?.kind !== "table" && args.rows !== undefined)
            throw new ToolArgumentError([
              "rows: only a table's copy takes it.",
            ]);
          const { value } = await copies.createCopy({
            actor,
            input: {
              sourcePublicationId: publication.id,
              ...(args.rows !== undefined ? { rows: args.rows } : {}),
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.folderId !== undefined
                ? { destinationFolderId: args.folderId }
                : {}),
            },
            requestId,
          });
          const { value: document, etag } = await reads.getDocument({
            actor,
            documentId: value.id,
          });
          return {
            document,
            etag,
            copiedFrom: {
              documentId: args.documentId,
              title: source?.title,
              publicationId: publication.id,
              revisionId: publication.revisionId,
            },
            next: {
              tool: "proposal_submit",
              targetDocumentId: args.documentId,
              submittedDocumentId: document.id,
              expectedPublicationId: publication.id,
            },
            ...addresses(document.id, document.kind),
          };
        },
      }),
    ];
  }

  return { guard, copyTool };
}
