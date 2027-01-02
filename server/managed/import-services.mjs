import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
// DG-212: registers the `history.digest` revision hook.
import "./revision-digest.mjs";
import { requireUuid, closedInput } from "./facts.mjs";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
} from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import {
  createSourceSelection,
  CONTENT_RENDERER,
  exactSource,
} from "./source-selection.mjs";
import {
  createContentServices,
  lockSourceDocuments,
  storedHeadingIds,
} from "./content-services.mjs";
import { auditBrandSwitch } from "./brand-mode.mjs";
import { diagnosticsInSent } from "./document-heading-ids.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { ASSET_KINDS, assetKind } from "./asset-kinds.mjs";
import { kindsPlaceable, requireKindsPlaceable } from "./catalog-documents.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { wsDocumentId } from "./profile-checks.mjs";
import { yamlBoundsDiagnostics } from "./safe-yaml.mjs";
import { declaredIds } from "./whiteboard-ids.mjs";
import {
  exportedFacts,
  exportedParents,
  importUnits,
  namedAsInFile,
  namedIds,
  ownedChartRefusal,
  relinked,
  writingOrder,
} from "./import-references.mjs";

/**
 * B7 dry-run-first import of local YAML documents into one managed folder.
 * Callers supply document bytes; this module never reads files. Preview writes
 * nothing. Apply re-plans, then commits each item in its own transaction with an
 * immutable receipt, so a failed run can be retried without duplication.
 * Out of scope by owner policy: permissions/grants, publication and automatic
 * seeding. History is imported only with includeHistory (owner decision
 * 2026-10-10): each item then carries its earlier versions, oldest first, and
 * the whole chain of one document commits in one transaction.
 */
export const IMPORT_LIMITS = Object.freeze({
  maxItems: 100,
  maxItemBytes: 2000000,
  maxTotalBytes: 50000000,
  maxPathBytes: 1024,
  maxReportedDiagnostics: 50,
});
export const IMPORT_REPORT_VERSION = 1;
export const IMPORT_RECEIPT_VERSION = 1;
export const IMPORT_REVISION_RECEIPT_VERSION = 1;
/** Per item and per run bounds for includeHistory. */
export const IMPORT_HISTORY_LIMITS = Object.freeze({
  maxListedVersions: 5000,
  maxImportedVersions: 1000,
  maxRunVersions: 20000,
  maxIdentityBytes: 256,
});
export const HISTORY_SOURCES = Object.freeze(["git", "atlas-export"]);
export const HISTORY_STATUSES = Object.freeze([
  "read",
  "not-in-repository",
  "untracked",
  "too-long",
  "unreadable",
  "not-in-export",
]);
/** Reasons a reader may give for a version it could not bring over. */
export const HISTORY_UNAVAILABLE = Object.freeze([
  "rename-not-followed",
  "deleted",
  "not-a-file",
  "too-large",
  "unreadable",
  "outside-root",
  "invalid-path",
  "version-limit",
  "hash-mismatch",
]);
const SCOPE = Object.freeze({
  history: "not-imported",
  permissions: "not-imported",
  publication: "none",
  seeding: "none",
});
const HISTORY_SCOPE = Object.freeze({ ...SCOPE, history: "imported" });
const control = (text) =>
  [...text].some((ch) => {
    const code = ch.codePointAt(0);
    return code < 32 || code === 127;
  });

/** Exact relative POSIX path; it is display provenance and the default import key. */
export function normalizeImportPath(path) {
  if (
    typeof path !== "string" ||
    !path.length ||
    Buffer.byteLength(path) > IMPORT_LIMITS.maxPathBytes ||
    !path.isWellFormed() ||
    control(path) ||
    path.includes("\\") ||
    path.startsWith("/") ||
    /^[a-zA-Z]:/.test(path)
  )
    return { ok: false, reason: "invalid-path" };
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === ".."))
    return { ok: false, reason: "invalid-path" };
  // DG-145, DG-221: the export roots of the kinds an import never creates
  // (images/, story-templates/ and the designs): an Image asset's image
  // object is not in its descriptor, and a design has its own create. Such a
  // file is not a diagram or a Markdown document either, whatever its
  // extension.
  if (segments.length > 1 && UNIMPORTABLE_ROOTS.has(segments[0]))
    return { ok: false, reason: "not-a-document" };
  // DG-136: a Markdown document is imported only from documents/, where an
  // operator export writes it; everywhere else only YAML is a document.
  if (importedRootKind(segments)?.markdown) {
    if (!path.endsWith(".md")) return { ok: false, reason: "not-a-document" };
  } else if (!/\.ya?ml$/.test(path) && !isDocumentPath(segments))
    return { ok: false, reason: "not-yaml" };
  const base = segments.at(-1);
  if (base === "atlas.config.yaml" || base === "atlas.config.yml")
    return { ok: false, reason: "not-a-document" };
  return { ok: true, path };
}
/**
 * DG-572: the kinds an import recognizes by the folder an operator export
 * writes them to: stories/, whiteboards/ and charts/.
 */
const ROOT_KINDS = new Map(
  ASSET_KINDS.filter((kind) =>
    ["story", "whiteboard", "chart"].includes(kind.format),
  ).map((kind) => [
    kind.exportRoot,
    { kind: kind.id, markdown: kind.format === "story" },
  ]),
);
const importedRootKind = (segments) =>
  segments.length > 1 ? ROOT_KINDS.get(segments[0]) : undefined;
/**
 * Export roots of the other kinds only their own create makes (`references:
 * "none"`), and of the profile kinds (DG-260): a project file is made only by
 * createProject, which also makes its folder and the owner's grant.
 */
const UNIMPORTABLE_ROOTS = new Set(
  ASSET_KINDS.filter(
    (kind) =>
      !ROOT_KINDS.has(kind.exportRoot) &&
      (kind.references === "none" || kind.format === "profile-descriptor"),
  ).map((kind) => kind.exportRoot),
);
const isDocumentPath = (segments) =>
  segments.length > 1 &&
  segments[0] === "documents" &&
  segments.at(-1).endsWith(".md");
/**
 * A file under components/ is a component by location; a
 * `.md` file under documents/ is a Markdown document (DG-136), the path an
 * operator export gives one; stories/, whiteboards/ and charts/ hold those
 * kinds (DG-572). Anything else is a diagram.
 */
export function kindForPath(path) {
  const segments = path.split("/");
  if (isDocumentPath(segments)) return "doc";
  const root = importedRootKind(segments);
  if (root) return root.kind;
  return segments[0] === "components" ? "component" : "diagram";
}
/**
 * DG-440: an import's refusal of a YAML text past its kind's resource bounds (safe-yaml.mjs
 * `yamlBoundsDiagnostics`, the bounds every YAML write holds), or null within them (and for a
 * Markdown document). `{ reason: "content-unreadable", diagnostics }`, the one
 * `content-unreadable` diagnostic a save of that text is refused with. A refused text is never
 * inspected or written: the current file is a `rejected` item, an earlier version a skipped
 * one, so a private draft cannot carry it past the bounds either.
 */
export function importBoundsRefusal(kind, text) {
  const diagnostics = yamlBoundsDiagnostics(kind, text);
  return diagnostics === null
    ? null
    : { reason: "content-unreadable", diagnostics };
}
export function contentHashOf(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}
/** Decodes exact UTF-8, keeping BOM/CRLF/NUL; returns null when bytes cannot round-trip. */
export function decodeImportBytes(bytes) {
  if (!(bytes instanceof Uint8Array))
    return { ok: false, reason: "invalid-bytes" };
  if (bytes.byteLength > IMPORT_LIMITS.maxItemBytes)
    return { ok: false, reason: "too-large" };
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return { ok: false, reason: "not-utf8" };
  }
  if (!Buffer.from(text, "utf8").equals(Buffer.from(bytes)))
    return { ok: false, reason: "not-utf8" };
  return { ok: true, text };
}
function boundedTitle(value) {
  if (typeof value !== "string") return null;
  const cleaned = [...value.trim()]
    .filter((ch) => !control(ch) && ch.codePointAt(0) !== 0)
    .join("")
    .trim();
  if (!cleaned.length || !cleaned.isWellFormed()) return null;
  let out = [...cleaned].slice(0, 512).join("");
  while (Buffer.byteLength(out) > 2048) out = [...out].slice(0, -1).join("");
  return out.length ? out : null;
}
/** The document title if the compiler found one, otherwise the file name stem. */
export function proposeTitle(specTitle, path) {
  return (
    boundedTitle(specTitle) ??
    boundedTitle(
      path
        .split("/")
        .at(-1)
        .replace(/\.(?:ya?ml|md)$/, ""),
    ) ??
    "Imported document"
  );
}
export function validateGitCommit(value) {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string" ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)
  )
    throw new StoreError("invalid-input");
  return value;
}
/** Mapping is {version:1, owners:{[path]: OwnerSelection}}. There is no default mapping. */
export function validateOwnerMapping(mapping, paths) {
  if (mapping === undefined || mapping === null) return new Map();
  closedInput(mapping, ["version", "owners"]);
  if (mapping.version !== 1) throw new StoreError("invalid-input");
  const owners = mapping.owners;
  closedInput(owners, Object.keys(owners ?? {}));
  const result = new Map();
  for (const [path, owner] of Object.entries(owners)) {
    if (!paths.includes(path)) throw new StoreError("invalid-input");
    validateRequest("OwnerSelection", owner);
    result.set(path, structuredClone(owner));
  }
  return result;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
/**
 * Terminal and bidirectional controls in a Git identity are replaced by their
 * visible `\uXXXX` text: C0, DEL, C1 (including the 0x9B CSI), the line and
 * paragraph separators, and the bidi marks, embeddings, overrides and
 * isolates (U+061C, U+200E, U+200F, U+202A-U+202E, U+2066-U+2069). The result
 * is bounded to 256 UTF-8 bytes, cut on a code point boundary.
 */
export function safeIdentity(value) {
  let out = String(value).replace(
    // eslint-disable-next-line no-control-regex -- exactly the controls being escaped.
    /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (ch) => `\\u${ch.codePointAt(0).toString(16).padStart(4, "0")}`,
  );
  if (Buffer.byteLength(out) <= IMPORT_HISTORY_LIMITS.maxIdentityBytes)
    return out;
  const chars = [...out];
  while (
    chars.length &&
    Buffer.byteLength(chars.join("")) > IMPORT_HISTORY_LIMITS.maxIdentityBytes
  )
    chars.pop();
  return chars.join("");
}
const identityText = (v) =>
  typeof v === "string" &&
  v.isWellFormed() &&
  !v.includes("\u0000") &&
  Buffer.byteLength(v) <= IMPORT_HISTORY_LIMITS.maxIdentityBytes;
/** Any relative POSIX path a history source reported (it need not be YAML). */
export function validHistoryPath(path) {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    Buffer.byteLength(path) <= IMPORT_LIMITS.maxPathBytes &&
    path.isWellFormed() &&
    !control(path) &&
    !path.includes("\\") &&
    !path.startsWith("/") &&
    path.split("/").every((s) => s !== "" && s !== "." && s !== "..")
  );
}
/**
 * Provenance of one version, closed per source. Author names and addresses are
 * kept as recorded (bounded, no NUL) except that control and bidi characters
 * are stored as visible escapes (`safeIdentity`); they are data and never
 * interpreted.
 */
export function validateProvenance(value, source) {
  const path = (p) => p === null || validHistoryPath(p);
  if (source === "git") {
    closedInput(value, [
      "source",
      "commit",
      "authorName",
      "authorEmail",
      "authoredAt",
      "committedAt",
      "originalPath",
    ]);
    if (
      value.source !== "git" ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.commit) ||
      !identityText(value.authorName) ||
      !identityText(value.authorEmail) ||
      !ISO_TIME.test(value.authoredAt ?? "") ||
      !ISO_TIME.test(value.committedAt ?? "") ||
      !path(value.originalPath)
    )
      throw new StoreError("invalid-input");
    return {
      ...value,
      authorName: safeIdentity(value.authorName),
      authorEmail: safeIdentity(value.authorEmail),
    };
  } else if (source === "atlas-export") {
    closedInput(value, [
      "source",
      "exportId",
      "documentId",
      "revisionId",
      "createdAt",
      "actorId",
      "originalPath",
    ]);
    if (
      value.source !== "atlas-export" ||
      ![
        value.exportId,
        value.documentId,
        value.revisionId,
        value.actorId,
      ].every((id) => typeof id === "string" && UUID.test(id)) ||
      !ISO_TIME.test(value.createdAt ?? "") ||
      !path(value.originalPath)
    )
      throw new StoreError("invalid-input");
  } else throw new StoreError("invalid-input");
  return { ...value };
}
/**
 * Validates the reader's history of one item: {source,status,versions}, where
 * versions are oldest first and each has either exact bytes or an unavailable
 * reason. Returns null when history was not requested.
 */
export function validateHistoryInput(history, includeHistory) {
  if (!includeHistory) {
    if (history !== undefined) throw new StoreError("invalid-input");
    return null;
  }
  closedInput(history, ["source", "status", "versions"]);
  const { source, status, versions } = history;
  if (
    !HISTORY_SOURCES.includes(source) ||
    !HISTORY_STATUSES.includes(status) ||
    !Array.isArray(versions) ||
    versions.length > IMPORT_HISTORY_LIMITS.maxListedVersions ||
    (status !== "read" && versions.length)
  )
    throw new StoreError("invalid-input");
  let withBytes = 0;
  const out = versions.map((v) => {
    closedInput(v, ["provenance", "bytes", "unavailable"]);
    const provenance = validateProvenance(v.provenance, source);
    const hasBytes = Object.hasOwn(v, "bytes"),
      hasReason = Object.hasOwn(v, "unavailable");
    if (hasBytes === hasReason) throw new StoreError("invalid-input");
    if (hasReason) {
      if (!HISTORY_UNAVAILABLE.includes(v.unavailable))
        throw new StoreError("invalid-input");
      return { provenance, unavailable: v.unavailable };
    }
    if (!(v.bytes instanceof Uint8Array)) throw new StoreError("invalid-input");
    withBytes++;
    return { provenance, bytes: Buffer.from(v.bytes) };
  });
  if (withBytes > IMPORT_HISTORY_LIMITS.maxImportedVersions)
    throw new StoreError("capacity-exceeded");
  return { source, status, versions: out };
}
/**
 * Pure chain decision for one item. `versions` are the reader's versions
 * (oldest first) followed by the current file as a `working-tree` version,
 * each annotated with `decoded` and, when decodable, `valid`. A shared
 * document may only hold valid revisions, so an invalid earlier version is
 * listed as skipped; a private draft keeps every decodable version. Earlier
 * versions with NUL bytes are binary. Consecutive identical Git versions (a
 * pure rename) and a current file equal to the last imported version are
 * listed as unchanged; exported Atlas revisions are never collapsed.
 */
export function planHistoryChain({ source, versions, disposition }) {
  let lastHash = null;
  return versions.map((v, index) => {
    const base = {
      index,
      provenance: v.provenance,
      contentHash: v.contentHash ?? null,
      byteLength: v.byteLength ?? null,
    };
    const skip = (reason) => ({ ...base, action: "skip", reason });
    if (v.unavailable) return skip(v.unavailable);
    if (!v.decoded.ok) return skip(v.decoded.reason);
    const current = v.provenance.source === "working-tree";
    if (!current && v.bytes.includes(0)) return skip("binary");
    if (v.refused) return skip(v.refused.reason);
    const out = { ...base, valid: v.valid, diagnosticCount: v.diagnosticCount };
    if (disposition === "shared" && !v.valid)
      return { ...out, action: "skip", reason: "invalid-for-shared-document" };
    if (lastHash === v.contentHash && (current || source === "git"))
      return { ...out, action: "skip", reason: "unchanged" };
    lastHash = v.contentHash;
    return { ...out, action: "import" };
  });
}
/** Digest of the imported chain: exact hashes and provenance, in order. */
export function historyDigestOf(entries) {
  return `sha256:${createHash("sha256")
    .update(
      canonicalMetadata(
        entries
          .filter((e) => e.action === "import")
          .map((e) => ({
            contentHash: e.contentHash,
            provenance: e.provenance,
          })),
      ),
    )
    .digest("hex")}`;
}
/**
 * Pure per-item decision. receipt is the earliest import receipt for the key in
 * this folder; inspection is null when local checks already rejected the item.
 * historyDigest is set only when history was requested. `refusal` is why a file that
 * belongs with others cannot be imported, and `draft` says that one of the files it is
 * imported together with does not check, so that all of them become drafts (DG-572).
 */
export function planItem({
  local,
  inspection,
  receipt,
  canCreate,
  owner,
  historyDigest = null,
  placeable = true,
  refusal = null,
  draft = false,
}) {
  if (!local.ok) return { action: "rejected", reason: local.reason };
  // DG-136: the target folder is (below) a fixed folder refusing the kind.
  if (!placeable) return { action: "rejected", reason: "folder-refuses-kind" };
  if (receipt) {
    if (receipt.opaque)
      return { action: "conflict", reason: "imported-revision-not-readable" };
    if (receipt.deletedAt !== null)
      return { action: "conflict", reason: "imported-document-deleted" };
    if (receipt.sourceContentHash !== local.contentHash)
      return { action: "conflict", reason: "source-changed-since-import" };
    if (historyDigest !== null && receipt.history !== "imported")
      return { action: "conflict", reason: "imported-without-history" };
    if (historyDigest !== null && receipt.historyDigest !== historyDigest)
      return { action: "conflict", reason: "history-changed-since-import" };
    return { action: "skip-identical", reason: "already-imported" };
  }
  // Shared documents and private drafts both need contributor create authority.
  if (!canCreate) return { action: "denied", reason: "create-not-authorized" };
  if (refusal) return { action: "rejected", reason: refusal };
  if (inspection.valid && !draft) {
    return {
      action: "create",
      disposition: "shared",
      owner: owner ? "mapping" : "operator",
    };
  }
  // Invalid content is retained only as the operator's private draft; its owner is immutable.
  if (owner)
    return {
      action: "rejected",
      reason: "owner-mapping-requires-valid-content",
    };
  return { action: "create", disposition: "private-draft", owner: "operator" };
}
const digestHistory = (h) => ({
  source: h.source,
  status: h.status,
  versions: h.versions.map((v) => ({
    action: v.action,
    reason: v.reason ?? null,
    contentHash: v.contentHash,
    provenance: v.provenance,
  })),
});
export function planDigest({
  folderId,
  gitCommit,
  items,
  includeHistory = false,
}) {
  return `sha256:${createHash("sha256")
    .update(
      canonicalMetadata({
        version: IMPORT_REPORT_VERSION,
        folderId,
        gitCommit,
        // Absent without history, so earlier plan digests are unchanged.
        ...(includeHistory ? { includeHistory: true } : {}),
        items: items.map((i) => ({
          ...(includeHistory && i.history
            ? { history: digestHistory(i.history) }
            : {}),
          importKey: i.importKey,
          contentHash: i.contentHash,
          kind: i.kind,
          title: i.title,
          action: i.action,
          disposition: i.disposition ?? null,
          owner: i.ownerSelection ?? null,
          existingDocumentId: i.existing?.documentId ?? null,
          // DG-572: only a file of an operator export has it.
          ...(i.exported ? { exported: i.exported } : {}),
        })),
      }),
    )
    .digest("hex")}`;
}
const PROPAGATED = new Set([
  "authentication-required",
  "store-unavailable",
  "transaction-retry-required",
  "transaction-closed",
]);
/** DG-137: a kind whose pins the server derives from its references (a Markdown document). */
const follows = (kind) => assetKind(kind)?.references === "follow";
/** DG-572: a diagram or component; every other kind is checked against a capture of its own. */
const isDialect = (kind) => assetKind(kind)?.format === "atlas-dialect";
/** DG-408: the hash and length of the text an import stores, which its receipts verify. */
const storedFacts = (text) => {
  const bytes = Buffer.from(text, "utf8");
  return {
    storedHash: contentHashOf(bytes),
    storedByteLength: bytes.byteLength,
  };
};
const safeVersion = (v) =>
  typeof v === "string" && /^[A-Za-z0-9._-]{1,32}$/.test(v) ? v : "unknown";

/**
 * Annotates every version of an import item `l` (the reader's, then the current file) with its
 * exact hash, decoding and validation, and plans which become revisions. A kind whose pins
 * follow its references (a Markdown document) has each version derived by `derive(kind, text)`
 * on its own, with no parent pins (DG-137): an import has no stored parent, and a pin carried
 * from one version's derivation into the next would be written without the commit's recheck.
 * Other kinds inspect each version against `captured`; the current file reuses `currentHandle`.
 * With `own`, they are derived as well (DG-572). `relink` writes each version's text to name
 * the copies this import makes; heading ids are matched before it.
 */
export async function planChain(
  sources,
  captured,
  l,
  currentHandle,
  currentValid,
  derive,
  { own = false, relink = (text) => text } = {},
) {
  const all = [
    ...l.history.versions,
    {
      provenance: { source: "working-tree", originalPath: l.sourcePath },
      bytes: l.bytes,
    },
  ];
  const annotated = [];
  // DG-408: each version is stored with its headings' ids, the previous version's given back.
  let head;
  for (const v of all) {
    if (v.unavailable) {
      annotated.push(v);
      continue;
    }
    const current = v.provenance.source === "working-tree",
      decoded = decodeImportBytes(v.bytes),
      a = {
        ...v,
        decoded,
        contentHash: contentHashOf(v.bytes),
        byteLength: v.bytes.byteLength,
      };
    // DG-440: an earlier version past the YAML bounds is skipped, never inspected. The
    // current file was refused before its chain was planned.
    const refused =
      decoded.ok && !current && !v.bytes.includes(0)
        ? importBoundsRefusal(l.kind, decoded.text)
        : null;
    if (refused) a.refused = refused;
    else if (decoded.ok && (current || !v.bytes.includes(0))) {
      head = storedHeadingIds(l.kind, decoded.text, head).text;
      const text = relink(head);
      const handle =
          follows(l.kind) || own
            ? await sources.inspect(await derive(l.kind, text), {
                kind: l.kind,
                yamlText: text,
              })
            : current
              ? currentHandle
              : await sources.inspect(captured, {
                  kind: l.kind,
                  yamlText: text,
                }),
        data = sources.get(handle);
      Object.assign(a, {
        handle,
        // DG-408: the text stored, and its hash and length; `contentHash` stays the file's.
        text,
        ...storedFacts(text),
        valid: data.valid === true,
        diagnosticCount: data.diagnostics.length,
        schemaVersion: safeVersion(
          assetKind(l.kind)?.schemaVersion ??
            data.inspection.dialectVersion ??
            null,
        ),
      });
    }
    annotated.push(a);
  }
  const entries = planHistoryChain({
    source: l.history.source,
    versions: annotated,
    disposition: currentValid ? "shared" : "private-draft",
  });
  return {
    entries,
    revisions: entries
      .filter((e) => e.action === "import")
      .map((e) => ({ ...annotated[e.index], entry: e })),
    digest: historyDigestOf(entries),
  };
}
export function createImportServices(config) {
  const c = createServiceContext(config),
    sources = createSourceSelection({ ...config, context: c }),
    content = config.contentServices ?? createContentServices(config),
    folders = config.folderServices ?? null;
  // DG-572: the content engine's `ws/` reference rewrite, loaded when a file names another.
  let engine;
  const contentEngine = () =>
    (engine ??= Promise.resolve()
      .then(
        config.loadEngine ??
          (() => import("../../.managed/content-engine.mjs")),
      )
      .catch((cause) => {
        engine = undefined;
        throw new StoreError("unavailable", { cause });
      }));

  // Each foreign receipt check gets its own copy of the read budget and hides every
  // policy/fact failure, so all non-visible receipts look identical. Only identity
  // and store failures propagate.
  async function readable(tx, actor, state, budget, resource) {
    try {
      await sources.load(
        tx,
        actor,
        { ...state, readBudget: { ...budget } },
        "document.read",
        resource,
      );
      return true;
    } catch (error) {
      if (!(error instanceof StoreError) || PROPAGATED.has(error.code))
        throw error;
      return false;
    }
  }
  // A receipt is disclosed and matched only for its own importer or a current reader
  // of the active document. Another operator's private draft stays invisible; that
  // operator's import creates a separate private document instead of revealing it.
  // A reader of the document who cannot read the recorded revision gets an opaque
  // conflict: no hash comparison and no revision ID.
  async function visibleReceipts(tx, actor, state, rows) {
    const budget = { ...state.readBudget },
      resolved = new Set(),
      out = [];
    for (const r of rows) {
      const key = r.details?.importKey;
      if (resolved.has(key)) continue;
      if (r.actorId === actor.id) {
        resolved.add(key);
        out.push({ ...r, opaque: false });
        continue;
      }
      if (r.deletedAt !== null) continue;
      const resource = { kind: "document", id: r.documentId };
      if (!(await readable(tx, actor, state, budget, resource))) continue;
      const revisionId = r.details?.revisionId;
      const exact =
        typeof revisionId === "string" &&
        (await readable(tx, actor, state, budget, { ...resource, revisionId }));
      resolved.add(key);
      out.push({ ...r, opaque: !exact });
    }
    return out;
  }
  /** The part of a read budget one check may use: each of a unit's checks gets the whole. */
  const fresh = (state) => ({
    ...state,
    readBudget: structuredClone(state.readBudget),
  });
  /** The pins of a diagram on those of its targets that `links` names, as a client would send them. */
  const linkedSelections = async (
    tx,
    { actor, state, text, links, excludePrivate },
  ) =>
    (
      await sources.diagramSelections(tx, {
        actor,
        state,
        yamlText: text,
        excludePrivate,
      })
    ).filter(({ reference }) => links.has(wsDocumentId(reference)));
  /**
   * What `text` is inspected against, as the importing actor and as a create would find it.
   *
   * DG-137: a kind whose pins follow its references (a Markdown document, a story) derives
   * them from each text: never from a shared capture, whose empty `selections` would leave
   * every reference unpinned. An import has no stored parent, so no version keeps a pin: a
   * target the importer cannot read is ref-missing, and every pin a written revision holds is
   * one the commit rechecks.
   *
   * DG-572: `peers` are the documents this import makes that are not stored yet, by ID, and
   * `draft` says that the text is for a private draft, which may name private drafts.
   */
  const captureText = (actor, folderId, run, text, { peers, draft }) =>
    c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        { kind } = run.local;
      if (peers.size) sources.restoring(state, { planned: peers });
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: isDialect(kind)
          ? await linkedSelections(tx, {
              actor,
              state,
              text,
              links: run.links,
              excludePrivate: !draft,
            })
          : [],
        completion: { kind, yamlText: text },
        overlay: () => sources.ownArea(tx, actor, state, folderId),
        ...(follows(kind)
          ? {
              references: {
                documentId: run.documentId,
                excludePrivate: !draft,
                parentPins: [],
              },
            }
          : {}),
      });
      return content.preparedCommands.createDiagnostics(tx, {
        actor,
        state,
        captured,
        kind,
        text,
        embeds: !captured.dependencies.some((pin) => peers.has(pin.documentId)),
      });
    });
  /** Inspects the current text of `run`, and all its versions once `history` is asked for. */
  async function inspectRun(actor, folderId, run, context) {
    const l = run.local,
      own = !isDialect(l.kind) || run.links.size > 0,
      derive = async (_, text) => {
        try {
          return await captureText(actor, folderId, run, text, context);
        } catch (error) {
          // A diagram whose references cannot be completed is checked without them, as a
          // file that names nothing of this import: its own diagnostics say what is missing.
          if (
            !isDialect(l.kind) ||
            !(error instanceof StoreError) ||
            PROPAGATED.has(error.code)
          )
            throw error;
          return run.captured;
        }
      };
    if (!context.history) {
      run.handle = await sources.inspect(
        own ? await derive(l.kind, l.text) : run.captured,
        { kind: l.kind, yamlText: l.text },
      );
      const data = sources.get(run.handle);
      run.inputs = data.inputs;
      run.inspection = {
        valid: data.valid === true,
        diagnostics: data.diagnostics,
        dialectVersion: data.inspection.dialectVersion ?? null,
        title: data.inspection.spec?.title,
      };
      return;
    }
    run.chain = await planChain(
      sources,
      run.captured,
      l,
      run.handle,
      run.inspection.valid && !context.draft,
      derive,
      { own, relink: run.relink },
    );
  }
  /** A document this import is about to make, in the shape `sources` reads stored ones. */
  const offered = (folderId, actor, run, draft) => {
    const last = run.chain?.revisions.at(-1),
      text = last?.text ?? run.local.text;
    return {
      d: {
        id: run.documentId,
        kind: run.local.kind,
        title: run.title ?? "",
        headRevisionId: run.revisionId,
        publicationId: null,
        visibility: draft ? "private" : "shared",
        folderId,
        ownerId: actor.id,
        parentDocumentId: run.parent?.documentId ?? null,
        deletedAt: null,
        catalogSource: null,
      },
      r: {
        id: run.revisionId,
        documentId: run.documentId,
        yaml: text,
        contentHash: contentHashOf(Buffer.from(text, "utf8")),
        valid: run.inspection?.valid ?? true,
        dependencies: [],
        catalogSnapshots: [],
        manifest: null,
        planned: { inputs: run.inputs ?? [], svg: false },
      },
    };
  };
  /**
   * DG-572: checks the files of one unit against each other, as they would be written, and
   * against `known`, the documents of earlier units that are not stored yet. Files that belong
   * together are shared together: when one does not check, all of them become private drafts,
   * and are checked again as such, since a draft may name a draft. `unit` is in writing order.
   * Sets each run's `draft`, and returns the unit's documents by ID.
   */
  async function inspectUnit({ actor, folderId, unit, ring, known }) {
    const together = unit.length > 1;
    const attempt = async (draft) => {
      const peers = new Map(known),
        offer = () => {
          for (const run of unit)
            if (together)
              peers.set(
                run.documentId,
                offered(folderId, actor, run, draft || !run.creates),
              );
        };
      const each = async (history) => {
        // What is named comes first; a ring needs a round more for each of its files.
        for (const run of [...unit].reverse()) {
          if (history && !run.local.history) continue;
          offer();
          await inspectRun(actor, folderId, run, { peers, draft, history });
        }
      };
      for (const run of unit)
        Object.assign(run, { inspection: null, inputs: null, chain: null });
      for (let round = 0; round <= (ring ? unit.length : 0); round++) {
        const before = canonicalMetadata(unit.map((run) => run.inputs ?? []));
        await each(false);
        if (before === canonicalMetadata(unit.map((run) => run.inputs ?? [])))
          break;
      }
      await each(true);
      offer();
      return peers;
    };
    let peers = await attempt(false);
    const draft = together && unit.some((run) => !run.inspection.valid);
    if (draft && !unit.some((run) => run.owner)) peers = await attempt(true);
    for (const run of unit) run.draft = draft;
    return new Map(
      unit.map((run) => [
        run.documentId,
        peers.get(run.documentId) ??
          offered(folderId, actor, run, !run.inspection.valid),
      ]),
    );
  }
  async function plan(args, keys) {
    closedInput(args, keys);
    const { actor, folderId, items, requestId } = args;
    requireUuid(folderId);
    commandAudit(actor ?? {}, "import.preview", requestId);
    const gitCommit = validateGitCommit(args.gitCommit);
    if (
      args.includeHistory !== undefined &&
      typeof args.includeHistory !== "boolean"
    )
      throw new StoreError("invalid-input");
    const includeHistory = args.includeHistory === true;
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > IMPORT_LIMITS.maxItems
    )
      throw new StoreError("invalid-input");
    let total = 0,
      listedVersions = 0;
    const seen = new Set(),
      local = items.map((item) => {
        closedInput(item, ["path", "bytes", "history", "exported"]);
        const exported = exportedFacts(item.exported);
        const history = validateHistoryInput(item.history, includeHistory);
        if (history) {
          listedVersions += history.versions.length;
          for (const v of history.versions)
            if (v.bytes) total += v.bytes.byteLength;
        }
        const p = normalizeImportPath(item.path);
        if (typeof item.path === "string") {
          if (seen.has(item.path)) throw new StoreError("invalid-input");
          seen.add(item.path);
        }
        const decoded = decodeImportBytes(item.bytes);
        if (item.bytes instanceof Uint8Array) total += item.bytes.byteLength;
        const bytes =
          item.bytes instanceof Uint8Array ? Buffer.from(item.bytes) : null;
        const base = {
          sourcePath: typeof item.path === "string" && p.ok ? item.path : null,
          importKey: p.ok ? item.path : null,
          contentHash: bytes ? contentHashOf(bytes) : null,
          byteLength: bytes ? bytes.byteLength : null,
          exported,
        };
        if (!p.ok) return { ...base, ok: false, reason: p.reason };
        if (!decoded.ok) return { ...base, ok: false, reason: decoded.reason };
        const kind = kindForPath(item.path);
        // DG-440: past the YAML bounds the item is rejected before any inspection.
        const refused = importBoundsRefusal(kind, decoded.text);
        if (refused) return { ...base, ok: false, ...refused };
        // DG-408: a Markdown document is stored with every heading's id (DG-317's rule), its
        // diagnostics positioned in that text; `contentHash` stays the file's, as the
        // receipts record it.
        const stored = storedHeadingIds(kind, decoded.text);
        return {
          ...base,
          ok: true,
          text: stored.text,
          insertions: stored.insertions,
          ...storedFacts(stored.text),
          bytes,
          kind,
          history,
        };
      });
    if (
      total > IMPORT_LIMITS.maxTotalBytes ||
      listedVersions > IMPORT_HISTORY_LIMITS.maxRunVersions
    )
      throw new StoreError("capacity-exceeded");
    const owners = validateOwnerMapping(
      args.ownerMapping,
      local.filter((l) => l.ok).map((l) => l.sourcePath),
    );
    if (owners.size && !folders?.ownerAssignments)
      throw new StoreError("unavailable");
    const parents = exportedParents(local);
    const keysToFind = local.filter((l) => l.ok).map((l) => l.importKey);
    const read = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        resource = { kind: "folder", id: folderId },
        facts = await c.load(tx, actor, state, "folder.read", resource);
      c.decide(facts, actor, state.now, "folder.read", resource);
      // The existing create evaluation is the contributor role proof for every import,
      // including private drafts; no draft-specific policy action exists yet.
      const canCreate = evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "document.create",
        resource,
        operation: { contentValidated: true },
      }).allowed;
      const receipts = await visibleReceipts(
        tx,
        actor,
        state,
        await tx.imports.findReceipts({
          tenantId: c.settings.tenantId,
          folderId,
          importKeys: keysToFind,
          actorId: actor.id,
        }),
      );
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: [],
      });
      const placeable = new Map();
      for (const kind of new Set(local.filter((l) => l.ok).map((l) => l.kind)))
        placeable.set(
          kind,
          await kindsPlaceable(tx, c, state, folderId, [kind]),
        );
      return { canCreate, receipts, captured, placeable };
    });
    const receipts = new Map();
    for (const r of read.receipts) {
      const d = r.details ?? {};
      if (receipts.has(d.importKey)) continue;
      receipts.set(
        d.importKey,
        r.opaque
          ? { documentId: r.documentId, opaque: true }
          : {
              documentId: r.documentId,
              revisionId:
                typeof d.revisionId === "string" ? d.revisionId : null,
              sourceContentHash: d.sourceContentHash,
              history: d.history ?? null,
              historyDigest: d.historyDigest ?? null,
              deletedAt: r.deletedAt ?? null,
              opaque: false,
            },
      );
    }
    // DG-572: what is known of each file before its text is checked: whether it makes a
    // document, under which ID, and what it names of this import.
    const runs = local.map((l, position) => ({
      position,
      local: l,
      receipt: l.ok ? (receipts.get(l.importKey) ?? null) : null,
      owner: l.ok ? (owners.get(l.sourcePath) ?? null) : null,
      captured: read.captured,
      documentId: null,
      revisionId: null,
      parent: null,
      links: new Set(),
      ids: new Map(),
      relink: (text) => text,
      inspection: null,
      handle: null,
      chain: null,
      draft: false,
      refusal: null,
    }));
    const placeable = (run) =>
      // An owned chart goes where its document goes.
      Boolean(run.local.exported?.parentDocumentId) ||
      read.placeable.get(run.local.kind) !== false;
    for (const run of runs)
      run.creates =
        run.local.ok && !run.receipt && read.canCreate && placeable(run);
    for (const run of runs) {
      const parent = runs[parents[run.position]] ?? null;
      run.refusal = ownedChartRefusal({ ...run, parent });
      if (run.refusal) run.creates = false;
      else if (run.creates) run.parent = parent;
    }
    const byExportedId = new Map();
    for (const run of runs) {
      if (!run.local.exported) continue;
      byExportedId.set(run.local.exported.documentId, run);
      if (run.creates)
        Object.assign(run, {
          documentId: randomUUID(),
          revisionId: randomUUID(),
        });
      else if (
        run.receipt &&
        !run.receipt.opaque &&
        run.receipt.deletedAt === null
      )
        run.documentId = run.receipt.documentId;
    }
    const texts = (l) => [
      l.text,
      ...(l.history?.versions ?? []).flatMap((v) => {
        const decoded = v.bytes ? decodeImportBytes(v.bytes) : { ok: false };
        return decoded.ok && !importBoundsRefusal(l.kind, decoded.text)
          ? [decoded.text]
          : [];
      }),
    ];
    for (const run of runs)
      run.names =
        run.local.ok && byExportedId.size
          ? namedIds(run.local.kind, texts(run.local)).flatMap(
              (id) => byExportedId.get(id)?.position ?? [],
            )
          : [];
    const graph = runs.map((run) => ({
      creates: run.creates,
      names: run.names,
      parent: run.parent?.position ?? null,
    }));
    /** Writes the text of `run` to name the copies that exist, or will when it is written. */
    const relinkRun = async (run, unit) => {
      for (const position of run.names) {
        const target = runs[position];
        if (
          target.documentId !== null &&
          (!target.creates || target.decided || unit.includes(position))
        )
          run.ids.set(target.local.exported.documentId, target.documentId);
      }
      if (!run.ids.size) return;
      const loaded = await contentEngine(),
        l = run.local;
      run.links = new Set(run.ids.values());
      run.relink = (text) => relinked(loaded, l.kind, text, run.ids);
      const text = run.relink(l.text);
      run.local = { ...l, text, ...storedFacts(text) };
    };
    const known = new Map(),
      units = [];
    for (const positions of importUnits(graph)) {
      const { order, ring } = writingOrder(positions, graph),
        unit = order
          .map((position) => runs[position])
          .filter((r) => r.local.ok);
      if (!unit.length) continue;
      for (const run of unit) await relinkRun(run, positions);
      const made = await inspectUnit({ actor, folderId, unit, ring, known });
      // Each version of a file names the newest one of the others, which a ring of files
      // cannot have before its own first version is written.
      if (ring && unit.some((run) => (run.chain?.revisions.length ?? 1) > 1))
        for (const run of unit) run.refusal = "history-of-linked-files";
      else if (unit.length > 1 && unit[0].draft && unit.some((r) => r.owner))
        for (const run of unit)
          run.refusal = "owner-mapping-requires-valid-content";
      for (const run of unit)
        if (
          run.creates &&
          !run.refusal &&
          !(run.owner && !run.inspection.valid)
        ) {
          run.decided = true;
          if (run.documentId !== null)
            known.set(run.documentId, made.get(run.documentId));
        }
      units.push({ runs: unit, ring });
    }
    for (const run of runs) {
      const { local: l, inspection, chain, receipt, owner } = run,
        decision = planItem({
          local: l,
          inspection,
          receipt,
          canCreate: read.canCreate,
          placeable: l.ok ? placeable(run) : true,
          owner,
          historyDigest: chain?.digest ?? null,
          refusal: run.refusal,
          draft: run.draft,
        });
      run.report = {
        sourcePath: l.sourcePath,
        importKey: l.importKey,
        kind: l.ok ? l.kind : null,
        // DG-572: an export records the title, which is not in every kind's text.
        title: l.ok
          ? proposeTitle(l.exported?.title ?? inspection.title, l.sourcePath)
          : null,
        contentHash: l.contentHash,
        byteLength: l.byteLength,
        valid: inspection ? inspection.valid : null,
        schemaVersion: inspection
          ? safeVersion(
              assetKind(l.kind)?.schemaVersion ?? inspection.dialectVersion,
            )
          : null,
        diagnosticCount: inspection
          ? inspection.diagnostics.length
          : (l.diagnostics?.length ?? 0),
        // DG-408: positioned in the file the operator sent. DG-440: a refusal past the
        // YAML bounds carries its one diagnostic, positioned in that file already.
        diagnostics: inspection
          ? diagnosticsInSent(
              namedAsInFile(
                inspection.diagnostics.slice(
                  0,
                  IMPORT_LIMITS.maxReportedDiagnostics,
                ),
                run.ids,
              ),
              l.insertions,
            )
          : (l.diagnostics ?? []),
        action: decision.action,
        ...(decision.disposition ? { disposition: decision.disposition } : {}),
        ...(decision.owner ? { owner: decision.owner } : {}),
        ...(owner ? { ownerSelection: owner } : {}),
        ...(decision.reason ? { reason: decision.reason } : {}),
        ...(l.exported
          ? {
              exported: {
                documentId: l.exported.documentId,
                parentDocumentId: l.exported.parentDocumentId,
              },
              // The other files of this import its text now names.
              linkedFiles: [...run.ids.keys()]
                .map((id) => byExportedId.get(id))
                .filter((target) => target !== run)
                .map((target) => target.local.sourcePath),
              ...(run.parent ? { belongsTo: run.parent.local.sourcePath } : {}),
            }
          : {}),
        ...(receipt
          ? {
              existing: receipt.opaque
                ? { documentId: receipt.documentId }
                : {
                    documentId: receipt.documentId,
                    revisionId: receipt.revisionId,
                  },
            }
          : {}),
        ...(chain
          ? {
              history: {
                source: l.history.source,
                status: l.history.status,
                importedVersions: chain.entries.filter(
                  (e) => e.action === "import",
                ).length,
                skippedVersions: chain.entries.filter(
                  (e) => e.action === "skip",
                ).length,
                historyDigest: chain.digest,
                versions: chain.entries,
              },
            }
          : {}),
      };
    }
    const reportItems = runs.map((run) => run.report);
    const summary = {};
    for (const i of reportItems)
      summary[i.action] = (summary[i.action] ?? 0) + 1;
    return {
      runs,
      units,
      gitCommit,
      includeHistory,
      report: {
        version: IMPORT_REPORT_VERSION,
        mode: "preview",
        folderId,
        actorId: actor.id,
        gitCommit,
        includeHistory,
        scope: includeHistory ? HISTORY_SCOPE : SCOPE,
        planDigest: planDigest({
          folderId,
          gitCommit,
          items: reportItems,
          includeHistory,
        }),
        summary,
        items: reportItems,
      },
    };
  }

  // Lock and re-read the key inside the item transaction: a concurrent or earlier
  // import wins and this item becomes a no-op rather than a duplicate.
  async function guard(tx, folderId, item, actor) {
    await tx.imports.lockKey({ folderId, importKey: item.local.importKey });
    const [existing] = await visibleReceipts(
      tx,
      actor,
      await c.authenticate(tx, actor),
      await tx.imports.findReceipts({
        tenantId: c.settings.tenantId,
        folderId,
        importKeys: [item.local.importKey],
        actorId: actor.id,
      }),
    );
    if (!existing) return null;
    const history = item.chain
      ? existing.details?.history === "imported" &&
        existing.details?.historyDigest === item.chain.digest
      : true;
    return {
      result:
        !existing.opaque &&
        existing.details?.sourceContentHash === item.local.contentHash &&
        existing.deletedAt === null &&
        history
          ? "skipped-identical"
          : "conflict",
      documentId: existing.documentId,
    };
  }
  async function receipt(
    tx,
    {
      actor,
      folderId,
      item,
      gitCommit,
      documentId,
      revisionId,
      version,
      disposition,
      ownerId,
      requestId,
      history = null,
      // DG-408: what the head must hold, the text as stored (a chain's: its last revision's).
      expected = item.local,
      // DG-572: a text that checks is a private draft too when what it belongs with does not.
      valid = disposition === "shared",
    },
  ) {
    const stored = await tx.imports.revisionFacts({ documentId, revisionId });
    if (
      stored.contentHash !== expected.storedHash ||
      stored.byteLength !== String(expected.storedByteLength)
    )
      throw new StoreError("conflict");
    await tx.imports.recordReceipt({
      actorId: actor.id,
      documentId,
      resourceVersion: version,
      requestId,
      details: {
        receiptVersion: IMPORT_RECEIPT_VERSION,
        folderId,
        importKey: item.local.importKey,
        sourcePath: item.local.sourcePath,
        sourceContentHash: item.local.contentHash,
        byteLength: item.local.byteLength,
        gitCommit,
        revisionId,
        disposition,
        ownerId,
        valid,
        ...(history ?? { history: "not-imported" }),
      },
    });
  }
  // One immutable provenance receipt per imported revision, in the creating
  // transaction. It records the original commit (or exported revision) and
  // contains no YAML. The stored hash and length are verified first.
  async function revisionReceipt(
    tx,
    { actor, folderId, item, revision, index, documentId, d, requestId },
  ) {
    const stored = await tx.imports.revisionFacts({
      documentId,
      revisionId: d.headRevisionId,
    });
    if (
      stored.contentHash !== revision.storedHash ||
      stored.byteLength !== String(revision.storedByteLength)
    )
      throw new StoreError("conflict");
    await tx.imports.recordRevisionReceipt({
      actorId: actor.id,
      documentId,
      resourceVersion: String(d.version),
      requestId,
      details: {
        receiptVersion: IMPORT_REVISION_RECEIPT_VERSION,
        folderId,
        importKey: item.local.importKey,
        revisionId: d.headRevisionId,
        chainIndex: index,
        versionIndex: revision.entry.index,
        sourceContentHash: revision.contentHash,
        byteLength: revision.byteLength,
        provenance: revision.provenance,
        // Commit authors and exported revision IDs come from the operator's
        // local files; the server records them as claimed, not verified.
        provenanceStatus: "claimed",
      },
    });
  }
  /**
   * DG-137: before a document's derived pins are rechecked and written, their documents are
   * locked as a content create or save locks them. Other kinds import without pins, unless they
   * name a file of the same import (DG-572).
   */
  async function lockPins(tx, actor, state, item, data) {
    if (
      (follows(item.local.kind) || item.links.size) &&
      data.documentIds.length
    )
      await lockSourceDocuments(c, tx, data.documentIds, actor, state);
  }
  const revisionInput = (actor, revision, data, kind) => ({
    sourceBytes: exactSource(revision.text),
    actorId: actor.id,
    schemaVersion: revision.schemaVersion,
    rendererVersion: CONTENT_RENDERER,
    summary: "",
    // DG-212: every revision an import writes is an import.
    kind: "import",
    valid: data.valid === true,
    diagnostics: data.diagnostics,
    reviewBasePublicationId: null,
    dependencies: data.dependencies,
    // DG-138: a document's override bases, derived with its pins.
    overrideBases: data.overrideBases ?? [],
    manifest: data.manifest.version === 2 ? data.manifest : undefined,
    assetIds: [],
    // DG-572: an earlier version may hold a board element a version in between does not: in
    // this history it came back, it was not given to something else.
    ...(assetKind(kind)?.format === "whiteboard"
      ? { returnedWhiteboardIds: [...declaredIds(revision.text)] }
      : {}),
  });
  /** What a shared file's create is asked for, beside its text: see `prepareCreate`. */
  const createInput = async (actor, folderId, item, text, schemaVersion) => ({
    folderId,
    title: item.report.title,
    kind: item.report.kind,
    yaml: text,
    schemaVersion,
    dependencySelections:
      isDialect(item.local.kind) && item.links.size
        ? await c.store.read(async (tx) =>
            linkedSelections(tx, {
              actor,
              state: await c.authenticate(tx, actor),
              text,
              links: item.links,
              excludePrivate: true,
            }),
          )
        : [],
  });
  const createOptions = (item) => ({
    // DG-212: the first revision of every import is an import too.
    revisionKind: "import",
    ...(assetKind(item.local.kind)?.format === "story" ? { story: true } : {}),
    ...(item.documentId ? { documentId: item.documentId } : {}),
  });
  /**
   * includeHistory: the whole chain of one document (create with the oldest
   * importable version, then one appended revision per later version, the
   * current file last) commits in one transaction with its per-revision
   * provenance receipts and the document receipt. A failure anywhere rolls the
   * document back completely, so a retry never duplicates revisions and other
   * users never see a half-imported history.
   */
  async function applyChain({ actor, folderId, item, gitCommit, requestId }) {
    const r = item.report,
      shared = r.disposition === "shared",
      chain = item.chain.revisions,
      first = chain[0];
    if (!chain.length || chain.at(-1).contentHash !== item.local.contentHash)
      throw new StoreError("precondition-failed");
    const created = shared
      ? await content.preparedCommands.prepareCreate(
          {
            actor,
            input: await createInput(
              actor,
              folderId,
              item,
              first.text,
              first.schemaVersion,
            ),
            requestId,
          },
          // DG-610: recorded below, for the last version alone.
          { ...createOptions(item), brandAudit: false },
        )
      : null;
    const assignment = item.owner
      ? await folders.ownerAssignments.prepare({
          actor,
          folderId,
          owner: item.owner,
        })
      : null;
    return c.store.transaction(
      async (tx) => {
        const existing = await guard(tx, folderId, item, actor);
        if (existing) return existing;
        const state = await c.authenticate(tx, actor);
        // DG-137: every revision's derived pins, locked once before the rechecks below.
        await lockPins(tx, actor, state, item, {
          documentIds: chain.flatMap((v) => sources.get(v.handle).documentIds),
        });
        let documentId, d;
        if (shared) {
          const out = await content.preparedCommands.execute(tx, {
            actor,
            prepared: created,
          });
          documentId = out.value.id;
        } else {
          // A private draft needs the same contributor role as document.create.
          await sources.load(
            tx,
            actor,
            state,
            "document.create",
            { kind: "folder", id: folderId },
            { contentValidated: true },
          );
          await requireKindsPlaceable(tx, c, state, folderId, [r.kind]);
          await sources.recheck(tx, { actor, state, prepared: first.handle });
          const data = sources.get(first.handle);
          documentId = (
            await tx.documents.createWithRevision({
              ...(item.documentId ? { id: item.documentId } : {}),
              folderId,
              ownerId: actor.id,
              title: r.title,
              kind: r.kind,
              visibility: "private",
              revision: revisionInput(actor, first, data, r.kind),
              audit: commandAudit(actor, "document.create", requestId),
            })
          ).id;
        }
        d = await tx.documents.get(documentId);
        await revisionReceipt(tx, {
          actor,
          folderId,
          item,
          revision: first,
          index: 0,
          documentId,
          d,
          requestId,
        });
        for (const [index, revision] of chain.entries()) {
          if (index === 0) continue;
          await sources.recheck(tx, {
            actor,
            state,
            prepared: revision.handle,
          });
          const data = sources.get(revision.handle);
          if (shared && data.valid !== true)
            throw new StoreError("precondition-failed");
          d = await tx.documents.append({
            documentId,
            expectedHeadRevisionId: d.headRevisionId,
            expectedVersion: d.version,
            revision: revisionInput(actor, revision, data, r.kind),
            audit: commandAudit(actor, "document.write", requestId),
          });
          await revisionReceipt(tx, {
            actor,
            folderId,
            item,
            revision,
            index,
            documentId,
            d,
            requestId,
          });
        }
        // DG-610: one row for the whole chain, when the document ends off brand.
        await auditBrandSwitch(tx, {
          actor,
          kind: r.kind,
          before: null,
          after: chain.at(-1).text,
          document: d,
          requestId,
        });
        // Prove the finished document under ordinary authoring policy.
        await sources.load(tx, actor, state, "document.write", {
          kind: "document",
          id: documentId,
          revisionId: d.headRevisionId,
        });
        let ownerId = actor.id;
        if (assignment) {
          const value = (
            await folders.ownerAssignments.apply(tx, {
              actor,
              documentId,
              prepared: assignment,
              ifMatch: aggregateEtag({
                tenantId: c.settings.tenantId,
                kind: "document",
                id: documentId,
                version: String(d.version),
              }),
              requestId,
            })
          ).value;
          ownerId = value.ownerId;
          d = await tx.documents.get(documentId);
        }
        await receipt(tx, {
          actor,
          folderId,
          item,
          gitCommit,
          documentId,
          revisionId: d.headRevisionId,
          version: String(d.version),
          disposition: shared ? "shared" : "private-draft",
          ownerId,
          requestId,
          expected: chain.at(-1),
          history: {
            history: "imported",
            historySource: r.history.source,
            historyDigest: item.chain.digest,
            revisionCount: chain.length,
          },
        });
        return {
          result: "created",
          documentId,
          revisionId: d.headRevisionId,
          revisionCount: chain.length,
          visibility: shared ? "shared" : "private",
          ownerId,
        };
      },
      {
        policyMutation:
          (shared &&
            content.preparedCommands.requiresPolicyMutation(created)) ||
          assignment !== null,
      },
    );
  }
  async function applyShared({ actor, folderId, item, gitCommit, requestId }) {
    const r = item.report;
    const handle = await content.preparedCommands.prepareCreate(
      {
        actor,
        input: await createInput(
          actor,
          folderId,
          item,
          item.local.text,
          r.schemaVersion,
        ),
        requestId,
      },
      createOptions(item),
    );
    const assignment = item.owner
      ? await folders.ownerAssignments.prepare({
          actor,
          folderId,
          owner: item.owner,
        })
      : null;
    return c.store.transaction(
      async (tx) => {
        const existing = await guard(tx, folderId, item, actor);
        if (existing) return existing;
        const created = await content.preparedCommands.execute(tx, {
          actor,
          prepared: handle,
        });
        const documentId = created.value.id,
          revisionId = created.value.headRevisionId;
        let value = created.value;
        if (assignment)
          value = (
            await folders.ownerAssignments.apply(tx, {
              actor,
              documentId,
              prepared: assignment,
              ifMatch: created.etag,
              requestId,
            })
          ).value;
        await receipt(tx, {
          actor,
          folderId,
          item,
          gitCommit,
          documentId,
          revisionId,
          version: "1",
          disposition: "shared",
          ownerId: value.ownerId,
          requestId,
        });
        return {
          result: "created",
          documentId,
          revisionId,
          visibility: "shared",
          ownerId: value.ownerId,
        };
      },
      {
        policyMutation:
          content.preparedCommands.requiresPolicyMutation(handle) ||
          assignment !== null,
      },
    );
  }
  async function applyDraft({ actor, folderId, item, gitCommit, requestId }) {
    const r = item.report;
    return c.store.transaction(async (tx) => {
      const existing = await guard(tx, folderId, item, actor);
      if (existing) return existing;
      const state = await c.authenticate(tx, actor);
      // A private draft needs the same contributor role as document.create. The
      // existing create evaluation is the role proof; folder.read is not enough.
      await sources.load(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: folderId },
        { contentValidated: true },
      );
      await requireKindsPlaceable(tx, c, state, folderId, [r.kind]);
      const data = sources.get(item.handle);
      await lockPins(tx, actor, state, item, data);
      await sources.recheck(tx, { actor, state, prepared: item.handle });
      if (data.valid) throw new StoreError("precondition-failed");
      const d = await tx.documents.createWithRevision({
        ...(item.documentId ? { id: item.documentId } : {}),
        folderId,
        ownerId: actor.id,
        title: r.title,
        kind: r.kind,
        visibility: "private",
        revision: {
          sourceBytes: exactSource(item.local.text),
          actorId: actor.id,
          schemaVersion: r.schemaVersion,
          rendererVersion: CONTENT_RENDERER,
          summary: "",
          kind: "import",
          valid: false,
          diagnostics: data.diagnostics,
          reviewBasePublicationId: null,
          dependencies: data.dependencies,
          overrideBases: data.overrideBases ?? [],
          manifest: data.manifest.version === 2 ? data.manifest : undefined,
          assetIds: [],
        },
        audit: commandAudit(actor, "document.create", requestId),
      });
      await auditBrandSwitch(tx, {
        actor,
        kind: r.kind,
        before: null,
        after: item.local.text,
        document: d,
        requestId,
      });
      // Prove the inserted record under ordinary private authoring policy before commit.
      await sources.load(tx, actor, state, "document.write", {
        kind: "document",
        id: d.id,
      });
      await receipt(tx, {
        actor,
        folderId,
        item,
        gitCommit,
        documentId: d.id,
        revisionId: d.headRevisionId,
        version: String(d.version),
        disposition: "private-draft",
        ownerId: actor.id,
        requestId,
      });
      return {
        result: "created",
        documentId: d.id,
        revisionId: d.headRevisionId,
        visibility: "private",
        ownerId: actor.id,
      };
    });
  }
  /**
   * DG-572: writes the files of one unit, a document with its charts or files that name each
   * other, in one transaction: all of them or none. Each document is created with its first
   * version; the files it names are written while that version waits for its pins.
   */
  async function applyUnit({
    actor,
    folderId,
    items,
    peers,
    gitCommit,
    requestIdOf,
  }) {
    const shared = items[0].report.disposition === "shared",
      own = new Set(items.map((item) => item.documentId)),
      versions = new Map(
        items.map((item) => [
          item,
          item.chain?.revisions ?? [
            {
              handle: item.handle,
              text: item.local.text,
              schemaVersion: item.report.schemaVersion,
            },
          ],
        ]),
      );
    for (const item of items)
      if (
        item.chain &&
        item.chain.revisions.at(-1)?.contentHash !== item.local.contentHash
      )
        throw new StoreError("precondition-failed");
    const assignments = new Map();
    for (const item of items)
      if (item.owner)
        assignments.set(
          item,
          await folders.ownerAssignments.prepare({
            actor,
            folderId,
            owner: item.owner,
          }),
        );
    return c.store.transaction(
      async (tx) => {
        const existing = new Map();
        for (const item of [...items].sort((a, b) =>
          a.local.importKey < b.local.importKey ? -1 : 1,
        )) {
          const found = await guard(tx, folderId, item, actor);
          if (found) existing.set(item, found);
        }
        if (existing.size) {
          // Another import made some of them meanwhile: what belongs together is not split.
          if (
            existing.size !== items.length ||
            [...existing.values()].some((e) => e.result === "conflict")
          )
            throw new StoreError("conflict");
          return existing;
        }
        const state = await c.authenticate(tx, actor);
        await sources.load(
          tx,
          actor,
          state,
          "document.create",
          { kind: "folder", id: folderId },
          { contentValidated: true },
        );
        await requireKindsPlaceable(tx, c, state, folderId, [
          ...new Set(
            items.filter((i) => !i.parent).map((item) => item.local.kind),
          ),
        ]);
        const foreign = items
          .flatMap((item) => versions.get(item))
          .flatMap((v) => sources.get(v.handle).documentIds)
          .filter((id) => !own.has(id));
        if (foreign.length)
          await lockSourceDocuments(c, tx, foreign, actor, state);
        for (const item of items)
          for (const version of versions.get(item)) {
            const checked = fresh(state);
            sources.restoring(checked, { planned: peers });
            await sources.recheck(tx, {
              actor,
              state: checked,
              prepared: version.handle,
            });
            if (shared && sources.get(version.handle).valid !== true)
              throw new StoreError("precondition-failed");
          }
        const write = async (position) => {
          const item = items[position];
          if (!item) return;
          const l = item.local,
            requestId = requestIdOf(item),
            all = versions.get(item),
            input = (version, index) => ({
              ...revisionInput(
                actor,
                version,
                sources.get(version.handle),
                l.kind,
              ),
              // What names this document pins its last version.
              ...(index === all.length - 1 ? { id: item.revisionId } : {}),
            });
          let d;
          for (const [index, version] of all.entries()) {
            const revision = input(version, index);
            if (index === 0) {
              const { dependencies } = revision;
              d = await tx.documents.createWithRevision({
                id: item.documentId,
                folderId,
                ownerId: actor.id,
                title: item.report.title,
                kind: l.kind,
                visibility: shared ? "shared" : "private",
                parentDocumentId: item.parent?.documentId ?? null,
                revision: {
                  ...revision,
                  dependencies: async () => {
                    await write(position + 1);
                    return dependencies;
                  },
                },
                audit: commandAudit(actor, "document.create", requestId),
              });
            } else
              d = await tx.documents.append({
                documentId: item.documentId,
                expectedHeadRevisionId: d.headRevisionId,
                expectedVersion: d.version,
                revision,
                audit: commandAudit(actor, "document.write", requestId),
              });
            if (item.chain)
              await revisionReceipt(tx, {
                actor,
                folderId,
                item,
                revision: version,
                index,
                documentId: item.documentId,
                d,
                requestId,
              });
          }
          // DG-610: one row for all its versions, when the document ends off brand.
          await auditBrandSwitch(tx, {
            actor,
            kind: l.kind,
            before: null,
            after: all.at(-1).text,
            document: d,
            requestId,
          });
        };
        await write(0);
        // Prove every finished document under ordinary authoring policy.
        for (const item of items)
          await sources.load(tx, actor, fresh(state), "document.write", {
            kind: "document",
            id: item.documentId,
            revisionId: item.revisionId,
          });
        // An owned chart's owner follows its document.
        for (const [item, prepared] of assignments)
          await folders.ownerAssignments.apply(tx, {
            actor,
            documentId: item.documentId,
            prepared,
            ifMatch: aggregateEtag({
              tenantId: c.settings.tenantId,
              kind: "document",
              id: item.documentId,
              version: String(
                (await tx.documents.get(item.documentId)).version,
              ),
            }),
            requestId: requestIdOf(item),
          });
        const outcomes = new Map();
        for (const item of items) {
          const d = await tx.documents.get(item.documentId),
            last = versions.get(item).at(-1);
          await receipt(tx, {
            actor,
            folderId,
            item,
            gitCommit,
            documentId: d.id,
            revisionId: d.headRevisionId,
            version: String(d.version),
            disposition: shared ? "shared" : "private-draft",
            ownerId: d.ownerId,
            requestId: requestIdOf(item),
            valid: sources.get(last.handle).valid === true,
            ...(item.chain
              ? {
                  expected: last,
                  history: {
                    history: "imported",
                    historySource: item.report.history.source,
                    historyDigest: item.chain.digest,
                    revisionCount: item.chain.revisions.length,
                  },
                }
              : {}),
          });
          outcomes.set(item, {
            result: "created",
            documentId: d.id,
            revisionId: d.headRevisionId,
            ...(item.chain
              ? { revisionCount: item.chain.revisions.length }
              : {}),
            visibility: shared ? "shared" : "private",
            ownerId: d.ownerId,
          });
        }
        return outcomes;
      },
      { policyMutation: assignments.size > 0 },
    );
  }
  /**
   * DG-572: what the plan decided about a unit was decided against documents that were not
   * stored yet. They are now: the unit is checked again, and must come out the same.
   */
  async function checkAgain({ actor, folderId, unit, items }) {
    const decided = items.map((item) => item.chain?.digest ?? null);
    const peers = await inspectUnit({
      actor,
      folderId,
      unit: items,
      ring: unit.ring,
      known: new Map(),
    });
    items.forEach((item, i) => {
      if (
        (item.inspection.valid && !item.draft) !==
          (item.report.disposition === "shared") ||
        (item.chain?.digest ?? null) !== decided[i]
      )
        throw new StoreError("precondition-failed");
    });
    return peers;
  }
  /** Writes one unit of a plan. `written` holds, by position, the documents made so far. */
  async function writeUnit({ runs, unit, items, written, ...rest }) {
    for (const item of items)
      for (const position of item.names) {
        const target = runs[position];
        if (
          !items.includes(target) &&
          target.creates &&
          item.ids.has(target.local.exported.documentId) &&
          written.get(position) !== target.documentId
        )
          throw new StoreError("precondition-failed");
      }
    const linked = items.length > 1 || items[0].links.size > 0,
      peers = linked ? await checkAgain({ ...rest, unit, items }) : null;
    if (items.length > 1) return applyUnit({ ...rest, items, peers });
    const [item] = items,
      { requestIdOf, ...one } = rest;
    const outcome = await (
      item.chain
        ? applyChain
        : item.report.disposition === "shared"
          ? applyShared
          : applyDraft
    )({ ...one, item, requestId: requestIdOf(item) });
    return new Map([[item, outcome]]);
  }
  const KEYS = [
    "actor",
    "folderId",
    "items",
    "gitCommit",
    "ownerMapping",
    "includeHistory",
    "requestId",
  ];
  return {
    /** Dry run: authorizes, inspects and plans. It performs no writes. */
    async preview(args) {
      return (await plan(args, KEYS)).report;
    },
    /** Executes a fresh plan; expectedPlanDigest optionally pins it to a reviewed preview. */
    async apply(args) {
      const { expectedPlanDigest, ...rest } = args ?? {};
      const { runs, units, gitCommit, report } = await plan(rest, KEYS);
      if (
        expectedPlanDigest !== undefined &&
        expectedPlanDigest !== report.planDigest
      )
        throw new StoreError("precondition-failed");
      const results = runs.map((run) => ({
          ...run.report,
          result: "not-applied",
        })),
        written = new Map();
      for (const unit of units) {
        const items = unit.runs.filter((run) => run.report.action === "create");
        if (!items.length) continue;
        try {
          const outcomes = await writeUnit({
            runs,
            unit,
            items,
            written,
            actor: rest.actor,
            folderId: rest.folderId,
            gitCommit,
            requestIdOf: (item) =>
              `${rest.requestId.slice(0, 120)}/${item.position}`,
          });
          for (const [item, outcome] of outcomes) {
            results[item.position] = { ...item.report, ...outcome };
            written.set(item.position, outcome.documentId);
          }
        } catch (error) {
          // Authentication loss stops the run; other failures are per item and retryable.
          if (error?.code === "authentication-required") throw error;
          for (const item of items)
            results[item.position] = {
              ...item.report,
              result: "failed",
              code: error instanceof StoreError ? error.code : "unavailable",
            };
        }
      }
      const summary = {};
      for (const i of results) summary[i.result] = (summary[i.result] ?? 0) + 1;
      return { ...report, mode: "apply", results: summary, items: results };
    },
  };
}
