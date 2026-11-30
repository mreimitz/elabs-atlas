import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { closedInput, FACTS_LIMITS, requireUuid } from "./facts.mjs";
import {
  commandAudit,
  createServiceContext,
  validateRequest,
} from "./service-context.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { INFRASTRUCTURE } from "./source-selection.mjs";
import { safeYaml } from "./safe-yaml.mjs";
import {
  IMAGE_DESCRIPTOR_MAX_BYTES,
  inspectImageDescriptor,
} from "./image-descriptor.mjs";
import { validatePromoteBinding } from "./repositories/platform.mjs";
import {
  DEFAULT_MAX_IMAGE_BYTES,
  validateImageUpload,
} from "./asset-validation.mjs";
import { newObjectKey } from "./byte-store.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { MAX_LINK_URL_LENGTH } from "./link-info.mjs";

/**
 * DG-145 step 2: promote an image of a Markdown document to an Image asset
 * document (`POST /api/v1/documents/{documentId}/image-assets`).
 *
 * The promote creates a new `image` document whose one revision links the
 * same stored image object as the source document; no bytes are copied and
 * the source document is not changed. Three checks decide it, in this order:
 *
 * 1. The caller may save the source document (`document.write`, the check a
 *    save makes), the source is a Markdown document (kind `doc`) or (DG-311)
 *    a profile file (kind `project` or `product`), and it is a shared
 *    original: visibility `shared` and no copy lineage, the bar
 *    folderProposal sets for a new Public document. A private copy keeps the
 *    publication's images (content-services `copy`), so promoting one would
 *    give a reader of the copied folder a shared Image, with no copy origin,
 *    that outlives their access to it (platform-plan: source-lineage
 *    revocation of personal copies). A private draft (an import's invalid
 *    document) is refused the same way.
 * 2. The image is one the source's next save by this caller would accept:
 *    the DG-139 rule (asset-services.mjs `createDocumentImages.derive`), run
 *    unchanged by the content service's own save as a dry run of a text that
 *    references only that image, against the source's head. That is the
 *    same rule, with the same inputs (head, inherited revision, copy
 *    lineage, the readable-earlier-revision callback), that the caller's
 *    next real save gets; it is reused, not re-implemented. The dry run
 *    writes nothing (its transaction is rolled back). Since DG-157 that
 *    rule also accepts any picture filed in the source's Media, linked or
 *    not, whoever uploaded it.
 *    DG-311: a profile file's save links no image (its pictures are Image
 *    asset documents named `ws/<id>`), so it has no such rule to run. For a
 *    profile source the image must be the caller's own upload staged for
 *    that document, unexpired and validated (asset-uploads.mjs
 *    `listUsable`, the save rule's first class): the upload a profile page's
 *    logo, icon or gallery makes just before its promote. The rule's other
 *    classes (linked to a revision, filed in Media) never apply, so an image
 *    linked only elsewhere, someone else's upload and an expired one are
 *    refused as for a Markdown source.
 * 3. The Image asset is created by the content service's internal
 *    `createImage` path (prepared create, then executed here): the normal
 *    create policy on the destination folder, the fixed folders that refuse
 *    the image kind (Components, Catalog), budgets and the `document.create`
 *    audit row.
 *
 * Every refusal in checks 1 and 2 (unknown or unreadable source, no write
 * access, an image id the save would not accept: unknown, linked only to
 * another document, another person's staged upload, an expired upload) is
 * the same StoreError `not-found` (404). Check 1 and 2 run before anything
 * reads the image object, so `createImage`'s own object check, which tells an
 * unknown object from a non-image one, is only reached for an object the
 * caller may use. Infrastructure failures pass through unchanged (503 or
 * 401), never as a 404. A source someone else holds a live draft lock on
 * (DG-204) refuses the dry run as it refuses a save: 409 `locked` naming the
 * holder. A profile source runs no dry run, and a promote leaves its text
 * unchanged: the lock is met by the write that names the new Image asset
 * (`PUT …/defaults` or the project's own save, both through `content.save`),
 * 409 `locked` there. A source the caller may write that is neither a
 * Markdown document nor a profile file (a diagram, an image, …) is 400
 * `invalid-request`, as an upload to it is. A Markdown or profile
 * source the caller may write that is private or a copy is StoreError
 * `private-source` (409 `conflict`, naming the reason): the caller already
 * sees both facts, and it is refused before the image is looked at, so it
 * tells nothing about the image.
 *
 * Idempotency (contract `Idempotency-Key`): the key is scoped to tenant,
 * actor and the operation `image.promote` in the shared `idempotency_results`
 * store, through the same bounded calls as approval (`lockOnly`, `getBounded`,
 * `putBounded`, each charged to the read budget) and behind the same
 * transaction advisory lock, so concurrent duplicates serialize. A retry with
 * the same key and the same canonical body returns the document it created,
 * read again as the caller (201, its current state and ETag) after the
 * current checks 1 and 2; the same key with another body is 409 `conflict`.
 * The stored result is the bounded binding
 * `{ version: 1, documentId }` only (`validatePromoteBinding`); any other
 * stored record is `unavailable` (503), as a bad approval binding is.
 *
 * Audit: `document.create` (written by the create) plus one `image.promote`
 * row on the new document, in the same transaction, naming the source
 * document and the image object.
 */
export const PROMOTE_OPERATION = "image.promote";
/** DG-259: the audit action of an image object stored from server-held bytes. */
export const SERVER_IMAGE_OPERATION = "image.server-bytes";
/** DG-313: the audit action and idempotency operation of an MCP picture add. */
export const ADD_OPERATION = "image.add";
/** DG-313: the longest recorded source address, as link-info's. */
export const IMAGE_SOURCE_URL_MAX = MAX_LINK_URL_LENGTH;
/** Reads of a source whose head moves during the check; the last race is 409 `conflict`. */
export const IMAGE_SOURCE_READS = 2;

const HASH = /^sha256:[a-f0-9]{64}$/;
const FINGERPRINT = /^sha256:[a-f0-9]{64}$/;
const OPTIONAL = Object.freeze(["alt", "caption", "credit"]);

/** Characters a JSON-style double-quoted YAML scalar writes escaped. */
const ESCAPED =
  // eslint-disable-next-line no-control-regex -- exactly the controls being escaped.
  /[\u0000-\u001f"\\\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g;
const SHORT = Object.freeze({
  '"': '\\"',
  "\\": "\\\\",
  "\n": "\\n",
  "\t": "\\t",
  "\r": "\\r",
});
const quote = (value) =>
  `"${value.replace(
    ESCAPED,
    (ch) => SHORT[ch] ?? `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )}"`;

/**
 * The canonical Image asset descriptor for `fields`: keys in the order
 * asset, title, alt, caption, credit, an absent optional field left out,
 * every value a double-quoted scalar. It is read back and must equal the
 * fields exactly and pass `inspectImageDescriptor`; past the descriptor's
 * 8,000 bytes it is `content-too-large` (413), as a too-large save is.
 */
export function writeImageDescriptor(fields) {
  const entries = [
    ["asset", fields.asset],
    ["title", fields.title],
    ...OPTIONAL.filter((key) => fields[key] !== undefined).map((key) => [
      key,
      fields[key],
    ]),
  ];
  for (const [, value] of entries)
    if (typeof value !== "string" || !value.isWellFormed())
      throw new StoreError("invalid-input");
  const text = entries
    .map(([key, value]) => `${key}: ${quote(value)}\n`)
    .join("");
  if (
    text.length > IMAGE_DESCRIPTOR_MAX_BYTES ||
    Buffer.byteLength(text, "utf8") > IMAGE_DESCRIPTOR_MAX_BYTES
  )
    throw new StoreError("content-too-large");
  const read = safeYaml(text);
  if (
    !read.ok ||
    JSON.stringify(Object.entries(read.value ?? {})) !==
      JSON.stringify(entries) ||
    !inspectImageDescriptor(text).valid
  )
    throw new StoreError("unavailable");
  return text;
}

/** The text whose dry-run save asks whether the source accepts the image. */
const probe = (assetId) => `![image](asset:${assetId})\n`;

/** A refusal is the uniform not-found; infrastructure passes through. */
function hidden(error) {
  if (
    error instanceof StoreError &&
    !INFRASTRUCTURE.has(error.code) &&
    error.code !== "policy-unavailable"
  )
    return new StoreError("not-found", { cause: error });
  return error;
}

/**
 * Check 1's copy-origin bar: a shared original, as folderProposal requires
 * of a document published into a new Public document.
 */
function original(d) {
  if (d.visibility !== "shared" || d.lineage !== null)
    throw new StoreError("private-source");
}

/** A concurrent change to the source between the read and the dry run. */
const raced = (error) =>
  error instanceof StoreError &&
  ["conflict", "precondition-failed"].includes(error.code);

/** The stored idempotent result: exactly `{ version: 1, documentId }`. */
function binding(record) {
  if (!FINGERPRINT.test(record?.fingerprint ?? ""))
    throw new StoreError("unavailable");
  return validatePromoteBinding(record.result);
}

/** Charges `bytes` of idempotency metadata to the request's read budget. */
function charge(state, bytes) {
  if (BigInt(bytes) > BigInt(state.readBudget.metadataBytes))
    throw new StoreError("capacity-exceeded");
  state.readBudget.metadataBytes = (
    BigInt(state.readBudget.metadataBytes) - BigInt(bytes)
  ).toString();
}

export function createImageAssetServices(config = {}) {
  const {
    contentServices,
    readServices,
    byteStore,
    fetchImage,
    ...serviceConfig
  } = config;
  if (
    typeof contentServices?.save !== "function" ||
    typeof contentServices?.preparedCommands?.prepareCreateImage !==
      "function" ||
    typeof contentServices?.preparedCommands?.execute !== "function" ||
    typeof readServices?.authoringDocument !== "function"
  )
    throw new Error("Image asset services need content and read services.");
  const c = createServiceContext(serviceConfig),
    commands = contentServices.preparedCommands,
    tenantId = c.settings.tenantId;

  /** Check 1 inside `tx`: the caller may save the source; its head. */
  async function writableSource(tx, actor, state, documentId) {
    const resource = { kind: "document", id: documentId },
      f = await c.load(tx, actor, state, "document.write", resource),
      d = f.documents[documentId];
    c.decide(f, actor, state.now, "document.write", {
      ...resource,
      revisionId: d.headRevisionId,
    });
    return { d, r: f.revisions[d.headRevisionId] };
  }

  /**
   * Checks 1 and 2: the image object's content hash when the source's next
   * save by `actor` would accept `assetId`; otherwise not-found. A source
   * saved concurrently (its head moved between the read and the dry run) is
   * read once more; a second race is 409 `conflict`.
   */
  async function usableImage(actor, documentId, assetId, requestId) {
    for (let attempt = 0; ; attempt += 1) {
      let source;
      try {
        source = await c.store.read(async (tx) => {
          const state = await c.authenticate(tx, actor),
            { d, r } = await writableSource(tx, actor, state, documentId);
          return {
            kind: d.kind,
            visibility: d.visibility,
            lineage: d.lineage,
            version: String(d.version),
            headRevisionId: d.headRevisionId,
            schemaVersion: r.schemaVersion,
          };
        });
      } catch (error) {
        throw hidden(error);
      }
      const profile = assetKind(source.kind)?.format === "profile-descriptor";
      if (source.kind !== "doc" && !profile)
        throw new StoreError("invalid-input");
      original(source);
      if (profile) return stagedImage(actor, documentId, assetId);
      let result;
      try {
        result = await contentServices.save({
          dryRun: true,
          actor,
          documentId,
          input: {
            expectedRevisionId: source.headRevisionId,
            yaml: probe(assetId),
            schemaVersion: source.schemaVersion,
            summary: "",
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: documentId,
            version: source.version,
          }),
          requestId,
        });
      } catch (error) {
        if (raced(error)) {
          if (attempt + 1 < IMAGE_SOURCE_READS) continue;
          throw new StoreError("conflict", { cause: error });
        }
        // DG-204: another person's live draft lock refuses the dry run as it
        // would the caller's next save. The caller passed the write check
        // (check 1), so they may learn the holder: 409 `locked`, not 404.
        if (error instanceof StoreError && error.code === "locked") throw error;
        throw hidden(error);
      }
      // A shared document refuses an unusable image (invalid-content,
      // above); a private one answers valid:false. Only valid:true accepts.
      if (result?.dryRun !== true || result.valid !== true)
        throw new StoreError("not-found");
      const hash = await c.store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return (await tx.assets.get(assetId)).contentHash;
      });
      if (typeof hash !== "string" || !HASH.test(hash))
        throw new StoreError("unavailable");
      return hash;
    }
  }

  /**
   * DG-311 check 2 for a profile source: the content hash of `assetId` when
   * it is `actor`'s own unexpired, validated upload staged for `documentId`;
   * otherwise not-found.
   */
  async function stagedImage(actor, documentId, assetId) {
    const hash = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await stagedFor(tx, actor, state, documentId, assetId);
      return (await tx.assets.get(assetId)).contentHash;
    });
    if (typeof hash !== "string" || !HASH.test(hash))
      throw new StoreError("unavailable");
    return hash;
  }

  /**
   * Inside `tx`: not-found unless `assetId` is `actor`'s own unexpired,
   * validated upload staged for `documentId`. Never the Media rule: a
   * profile page's upload is filed in its Media too, where any writer could
   * otherwise promote another person's picture.
   */
  async function stagedFor(tx, actor, state, documentId, assetId) {
    const usable = await tx.assetUploads.listUsable({
      documentId,
      subjectId: actor.id,
      assetIds: [assetId],
      now: new Date(state.now).toISOString(),
    });
    if (!usable.includes(assetId)) throw new StoreError("not-found");
  }

  /** A stored result for this key: the same body's document, read again. */
  async function replay(actor, record, fingerprint) {
    if (record.fingerprint !== fingerprint) throw new StoreError("conflict");
    const { documentId } = binding(record);
    const value = await readServices.authoringDocument({ actor, documentId });
    return {
      value,
      etag: aggregateEtag({
        tenantId,
        kind: "document",
        id: value.id,
        version: String(value.version),
      }),
    };
  }

  async function promote(args) {
    closedInput(args, [
      "actor",
      "documentId",
      "input",
      "idempotencyKey",
      "requestId",
    ]);
    const { actor, documentId, idempotencyKey, requestId } = args,
      input = structuredClone(validateRequest("PromoteImage", args.input));
    requireUuid(documentId);
    requireUuid(input.assetId);
    requireUuid(input.folderId);
    requireUuid(idempotencyKey);
    const audit = commandAudit(actor, PROMOTE_OPERATION, requestId),
      identity = {
        tenantId,
        actorId: actor.id,
        operation: PROMOTE_OPERATION,
        key: idempotencyKey,
      },
      fingerprint = `sha256:${createHash("sha256")
        .update(
          canonicalMetadata({
            version: 1,
            tenantId,
            actorId: actor.id,
            operation: PROMOTE_OPERATION,
            documentId,
            input,
          }),
        )
        .digest("hex")}`;
    const hash = await usableImage(actor, documentId, input.assetId, requestId);
    const earlier = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        stored = await tx.idempotency.getBounded({
          ...identity,
          maxBytes: state.readBudget.metadataBytes,
        });
      charge(state, stored.metadataBytes);
      return stored.record;
    });
    if (earlier) return replay(actor, earlier, fingerprint);
    const descriptor = writeImageDescriptor({
      asset: hash,
      title: input.title,
      ...Object.fromEntries(
        OPTIONAL.filter((key) => input[key] !== undefined).map((key) => [
          key,
          input[key],
        ]),
      ),
    });
    const handle = await commands.prepareCreateImage({
      actor,
      folderId: input.folderId,
      title: input.title,
      descriptor,
      assetId: input.assetId,
      requestId,
    });
    const outcome = await c.store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        // Concurrent duplicates serialize here (approval's advisory lock).
        await tx.idempotency.lockOnly(identity);
        const stored = await tx.idempotency.getBounded({
          ...identity,
          maxBytes: state.readBudget.metadataBytes,
        });
        charge(state, stored.metadataBytes);
        if (stored.record) return { stored: stored.record };
        // Check 1 again under the writing transaction; for a profile
        // source (DG-311) check 2 too, so a staging that expired since is
        // refused.
        let source;
        try {
          source = (await writableSource(tx, actor, state, documentId)).d;
        } catch (error) {
          throw hidden(error);
        }
        original(source);
        if (assetKind(source.kind)?.format === "profile-descriptor")
          await stagedFor(tx, actor, state, documentId, input.assetId);
        const created = await commands.execute(tx, {
          actor,
          prepared: handle,
        });
        await tx.audit.append({
          ...audit,
          resourceId: created.value.id,
          details: { sourceDocumentId: documentId, assetId: input.assetId },
        });
        const written = await tx.idempotency.putBounded({
          ...identity,
          fingerprint,
          result: validatePromoteBinding({
            version: 1,
            documentId: created.value.id,
          }),
          maxBytes: state.readBudget.metadataBytes,
        });
        charge(state, written.metadataBytes);
        return { created };
      },
      { policyMutation: commands.requiresPolicyMutation(handle) },
    );
    if (outcome.stored) return replay(actor, outcome.stored, fingerprint);
    return outcome.created;
  }

  /**
   * DG-259: an Image asset in `folderId` from image bytes the server itself
   * holds (a release catalog icon), where no Markdown document exists to
   * stage an upload on. The bytes pass the upload's own check
   * (asset-validation.mjs `validateImageUpload`, the same cap as an upload;
   * a refusal is `invalid-upload` with the check's reason) before anything
   * is read or written. Then `document.create` on the folder (read only, as
   * an upload decides before its body), the image object and its bytes with
   * one `image.server-bytes` audit row naming the folder, and the Image
   * document through the content service's internal `createImage` (the
   * normal create's rules again, under its own lock). `title` and `alt` go
   * into the canonical descriptor.
   *
   * Internal: no route and no MCP tool reaches it (a caller's bytes go
   * through `assets.upload` or, from MCP, through `add` below, which writes
   * its own `image.add` audit row and is idempotent). Its callers are the
   * product services' create from a catalog entry and the starter seed.
   */
  async function createFromBytes(args) {
    closedInput(args, [
      "actor",
      "folderId",
      "title",
      "alt",
      "declaredType",
      "bytes",
      "requestId",
    ]);
    const { actor, folderId, title, alt, requestId } = args;
    requireUuid(folderId);
    if (
      typeof byteStore?.put !== "function" ||
      typeof contentServices.createImage !== "function" ||
      typeof contentServices.authorizeCreate !== "function"
    )
      throw new StoreError("unavailable");
    const checked = validateImageUpload({
      bytes: args.bytes,
      declaredType: args.declaredType,
      maxBytes: Math.min(
        DEFAULT_MAX_IMAGE_BYTES,
        (c.settings.limits ?? FACTS_LIMITS).maxClosureBytes,
      ),
    });
    if (!checked.ok) {
      const error = new StoreError("invalid-upload");
      error.upload = checked;
      throw error;
    }
    const descriptor = writeImageDescriptor({
      asset: checked.contentHash,
      title,
      ...(alt === undefined ? {} : { alt }),
    });
    await contentServices.authorizeCreate({ actor, folderId });
    const audit = commandAudit(actor, SERVER_IMAGE_OPERATION, requestId);
    const assetId = await c.store.transaction(async (tx) => {
      await c.authenticate(tx, actor);
      const objectKey = newObjectKey();
      const asset = await tx.assets.createValidated({
        objectKey,
        contentHash: checked.contentHash,
        byteLength: checked.byteLength,
        contentType: checked.contentType,
      });
      await byteStore.put(tx, objectKey, args.bytes);
      await tx.audit.append({
        ...audit,
        resourceId: folderId,
        details: {
          assetId: asset.id,
          contentType: checked.contentType,
          byteLength: checked.byteLength,
          contentHash: checked.contentHash,
        },
      });
      return asset.id;
    });
    return contentServices.createImage({
      actor,
      folderId,
      title,
      descriptor,
      assetId,
      requestId,
    });
  }

  /** The upload cap for a picture this service stores (DG-157). */
  const maxImageBytes = () =>
    Math.min(
      DEFAULT_MAX_IMAGE_BYTES,
      (c.settings.limits ?? FACTS_LIMITS).maxClosureBytes,
    );

  /** A refused picture: `invalid-upload` carrying the check's answer. */
  function uploadRefusal(checked) {
    const error = new StoreError("invalid-upload");
    error.upload = checked;
    return error;
  }

  /** An optional recorded source address: http(s), no credentials. */
  function sourceAddress(value) {
    if (value === undefined) return undefined;
    if (
      typeof value !== "string" ||
      !value ||
      value.length > IMAGE_SOURCE_URL_MAX ||
      !value.isWellFormed()
    )
      throw new StoreError("invalid-input");
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new StoreError("invalid-input");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.href.length > IMAGE_SOURCE_URL_MAX
    )
      throw new StoreError("invalid-input");
    return url.href;
  }

  /**
   * DG-313: a new Image asset in `folderId` from a caller's picture, for MCP
   * `image_create`. `source` is exactly one of `{ kind: "data", bytes,
   * mediaType }` (bytes the caller sent) or `{ kind: "url", url }` (a public
   * https address the server downloads through `fetchImage`,
   * image-fetch.mjs). `input` is `{ title, alt?, caption?, credit?,
   * sourceUrl? }` with a promote body's field rules (`PromoteImage`);
   * `sourceUrl` (where the picture came from, for the record) is written to
   * the audit row only, since the descriptor has no such key.
   *
   * Order: the fields and the source's shape (400); for data, the upload
   * check (`validateImageUpload`, the web upload's cap; a refusal is
   * `invalid-upload` with the check's reason); `document.create` on the
   * folder (read only, so a reader is refused before any download or
   * write); an earlier result for the idempotency key (replayed before any
   * download); for a url, the guarded download and the same upload check on
   * its bytes; then two transactions. The first stores the image object and
   * its bytes. The second, under the key's advisory lock, rechecks the key,
   * creates the Image asset through the content service's prepared create
   * (the normal create policy and budgets, the folder kinds that refuse an
   * image, the `document.create` audit row), appends one `image.add` row on
   * the new document (`source`: `data` or `url`, the address, the image
   * object, its type, size and hash) and stores the key's result
   * `{ version: 1, documentId }`.
   *
   * Two transactions, not one: the prepared create reads the image object
   * in its own read transaction (`prepareCreateImage`), so the object must
   * be committed first, as for an upload. If the second transaction fails,
   * or a concurrent duplicate with the same key loses the race and replays,
   * the first one's image object stays stored and unlinked, as an abandoned
   * upload's does; nothing reaches it.
   *
   * Idempotency: the key is scoped to tenant, caller and `image.add`; the
   * fingerprint covers the folder, the fields and the source (the bytes'
   * hash and type, or the address). The same key and body answer the same
   * document again, read as the caller; another body is 409 `conflict`.
   */
  async function add(args) {
    closedInput(args, [
      "actor",
      "folderId",
      "input",
      "source",
      "idempotencyKey",
      "requestId",
    ]);
    const { actor, folderId, idempotencyKey, requestId } = args;
    requireUuid(folderId);
    requireUuid(idempotencyKey);
    const raw = args.input;
    closedInput(raw, ["title", "alt", "caption", "credit", "sourceUrl"]);
    const fields = Object.fromEntries(
      ["title", ...OPTIONAL]
        .filter((key) => raw[key] !== undefined)
        .map((key) => [key, raw[key]]),
    );
    // A promote body's field rules (title 1..500, alt 1,000, caption 2,000,
    // credit 500, no NUL or lone surrogate); the folder stands in for the
    // promote's image id, which an add does not have.
    validateRequest("PromoteImage", {
      assetId: folderId,
      folderId,
      ...fields,
    });
    const sourceUrl = sourceAddress(raw.sourceUrl);
    const source = args.source;
    if (source?.kind === "data")
      closedInput(source, ["kind", "bytes", "mediaType"]);
    else if (source?.kind === "url") closedInput(source, ["kind", "url"]);
    else throw new StoreError("invalid-input");
    if (
      typeof byteStore?.put !== "function" ||
      typeof contentServices.authorizeCreate !== "function" ||
      (source.kind === "url" && typeof fetchImage !== "function")
    )
      throw new StoreError("unavailable");
    const maxBytes = maxImageBytes();
    let checked;
    let origin;
    if (source.kind === "data") {
      checked = validateImageUpload({
        bytes: source.bytes,
        declaredType: source.mediaType,
        maxBytes,
      });
      if (!checked.ok) throw uploadRefusal(checked);
      origin = { kind: "data", contentHash: checked.contentHash };
    } else {
      if (typeof source.url !== "string") throw new StoreError("invalid-input");
      origin = { kind: "url", url: source.url };
    }
    const identity = {
        tenantId,
        actorId: actor.id,
        operation: ADD_OPERATION,
        key: idempotencyKey,
      },
      fingerprint = `sha256:${createHash("sha256")
        .update(
          canonicalMetadata({
            version: 1,
            tenantId,
            actorId: actor.id,
            operation: ADD_OPERATION,
            folderId,
            input: {
              ...fields,
              ...(sourceUrl === undefined ? {} : { sourceUrl }),
            },
            source: origin,
          }),
        )
        .digest("hex")}`;
    await contentServices.authorizeCreate({ actor, folderId });
    const earlier = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        stored = await tx.idempotency.getBounded({
          ...identity,
          maxBytes: state.readBudget.metadataBytes,
        });
      charge(state, stored.metadataBytes);
      return stored.record;
    });
    if (earlier) return replay(actor, earlier, fingerprint);
    let bytes = source.bytes;
    let fetchedFrom;
    if (source.kind === "url") {
      const fetched = await fetchImage({ actor, url: source.url, maxBytes });
      bytes = fetched.bytes;
      fetchedFrom = fetched.url;
      checked = validateImageUpload({
        bytes,
        declaredType: fetched.contentType,
        maxBytes,
      });
      if (!checked.ok) throw uploadRefusal(checked);
    }
    const descriptor = writeImageDescriptor({
      asset: checked.contentHash,
      ...fields,
    });
    const assetId = await c.store.transaction(async (tx) => {
      await c.authenticate(tx, actor);
      const objectKey = newObjectKey();
      const asset = await tx.assets.createValidated({
        objectKey,
        contentHash: checked.contentHash,
        byteLength: checked.byteLength,
        contentType: checked.contentType,
      });
      await byteStore.put(tx, objectKey, bytes);
      return asset.id;
    });
    const handle = await commands.prepareCreateImage({
      actor,
      folderId,
      title: fields.title,
      descriptor,
      assetId,
      requestId,
    });
    const audit = commandAudit(actor, ADD_OPERATION, requestId);
    const outcome = await c.store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        await tx.idempotency.lockOnly(identity);
        const stored = await tx.idempotency.getBounded({
          ...identity,
          maxBytes: state.readBudget.metadataBytes,
        });
        charge(state, stored.metadataBytes);
        if (stored.record) return { stored: stored.record };
        const created = await commands.execute(tx, {
          actor,
          prepared: handle,
        });
        await tx.audit.append({
          ...audit,
          resourceId: created.value.id,
          details: {
            folderId,
            source: source.kind,
            ...(fetchedFrom === undefined
              ? {}
              : { url: source.url, fetchedUrl: fetchedFrom }),
            ...(sourceUrl === undefined ? {} : { sourceUrl }),
            assetId,
            contentType: checked.contentType,
            byteLength: checked.byteLength,
            contentHash: checked.contentHash,
          },
        });
        const written = await tx.idempotency.putBounded({
          ...identity,
          fingerprint,
          result: validatePromoteBinding({
            version: 1,
            documentId: created.value.id,
          }),
          maxBytes: state.readBudget.metadataBytes,
        });
        charge(state, written.metadataBytes);
        return { created };
      },
      { policyMutation: commands.requiresPolicyMutation(handle) },
    );
    if (outcome.stored) return replay(actor, outcome.stored, fingerprint);
    return outcome.created;
  }

  return Object.freeze({ promote, createFromBytes, add });
}
