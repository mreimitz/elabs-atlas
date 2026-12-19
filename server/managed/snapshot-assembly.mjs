import { randomBytes } from "node:crypto";
import contract from "./managed-contract.mjs";
import { hashMetadata, canonicalMetadata } from "./content-compatibility.mjs";
import { mapScopedDiagnostic, validateManagedModel } from "./projections.mjs";
import { factFailure } from "./facts.mjs";
import {
  safeYaml,
  WHITEBOARD_READ_BUDGET,
  YAML_CATALOG_WRITE_LIMITS,
  YAML_WRITE_LIMITS,
  yamlWriteProblem,
} from "./safe-yaml.mjs";
import { assetKind, MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";
import { hunkBody, lineScript } from "./line-diff.mjs";

/** The YAML write bounds `safeYaml`'s read budget holds with the same numbers (DG-443). */
const READ_BUDGET_BOUNDS = new Set(["bytes", "depth", "flowDepth", "indent"]);

const token = () => `snapshot:${randomBytes(24).toString("base64url")}`;
const key = (r) => JSON.stringify([r.documentId, r.id]);
/**
 * DG-137 (D9): whether `r`'s pins are followed references (its document's
 * kind has `references: "follow"`, a Markdown document) rather than closure.
 */
const followsReferences = (facts, r) =>
  assetKind(facts.documents?.[r.documentId]?.kind)?.references === "follow";
/** Rendering inventory contains ordinary reference descendants only. Origin,
 * catalog source containers and comparison-base proof records remain internal.
 * A revision whose pins are followed references (DG-137, D9) renders none of
 * them as members: each part is resolved for its reader by the resolver. */
export function scopedRenderMembers(facts, selectedRoot, unavailable = null) {
  // DG-301: references a partial read could not authorize (`unavailableParts`
  // of the policy decision): neither they nor anything below them render.
  const skipped = (kind, reference) =>
    unavailable?.some((u) => u.kind === kind && u.reference === reference) ===
    true;
  const revisions = [],
    components = new Map(),
    catalog = new Map(),
    assets = new Set(),
    seen = new Set();
  const pinsOf = (r) => (followsReferences(facts, r) ? [] : r.dependencies);
  function visit(r, root = false) {
    if (seen.has(key(r))) return;
    seen.add(key(r));
    revisions.push(r);
    for (const pin of pinsOf(r)) {
      if (pin.kind !== "diagram") factFailure();
      if (skipped("component", pin.reference)) continue;
      const child = facts.revisions[pin.revisionId];
      if (!child || child.documentId !== pin.documentId) factFailure();
      const prior = components.get(pin.reference);
      if (prior && key(prior) !== key(child)) factFailure();
      if (key(child) === key(selectedRoot)) factFailure();
      components.set(pin.reference, child);
      visit(child);
    }
    for (const entry of r.catalogSnapshots) {
      if (skipped("catalog", entry.reference)) continue;
      const prior = catalog.get(entry.reference);
      if (prior && canonicalMetadata(prior) !== canonicalMetadata(entry))
        factFailure();
      catalog.set(entry.reference, entry);
    }
    for (const id of r.assetIds) assets.add(id);
    if (root && r.closureComplete !== true) factFailure();
  }
  visit(selectedRoot, true);
  if (
    components.size > 99 ||
    catalog.size > 1000 ||
    assets.size > 500 ||
    revisions.length > 100
  )
    factFailure("read-budget-exceeded");
  // DG-110: the pin authority of each reference. The selected root's own pins
  // are read first (revisions[0]); otherwise the first pin in traversal order.
  // Every pin of one reference names the same revision (checked above), so
  // only the publication-versus-revision authority can differ.
  const publications = new Map();
  for (const r of revisions)
    for (const pin of pinsOf(r))
      if (
        !skipped("component", pin.reference) &&
        !publications.has(pin.reference)
      )
        publications.set(
          pin.reference,
          pin.authority?.type === "publication"
            ? pin.authority.publicationId
            : null,
        );
  return {
    revisions,
    components: [...components]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([reference, revision]) => ({
        reference,
        revision,
        publicationId: publications.get(reference) ?? null,
      })),
    catalog: [...catalog.values()].sort((a, b) =>
      a.reference.localeCompare(b.reference),
    ),
    assets: [...assets].sort().map((id) => facts.assets[id]),
  };
}
/**
 * Exact full-entry hashes are retained while fields are selected explicitly.
 * `componentSource(member)` is the caller's own per-component read decision
 * (DG-110): it returns `{documentId}` (the pinned revision's own document for
 * a revision pin, the publication's target for a publication pin) only when
 * the actor may read it, else null. Closure authorization alone never adds a
 * `source`, and a denied member carries no `source` key at all.
 */
export function assembleRenderSnapshot({
  scope,
  selectedRoot,
  renderMembers,
  authorizedClosure,
  componentSource,
  unavailable = null,
}) {
  if (!authorizedClosure || selectedRoot.closureComplete !== true)
    factFailure();
  const safeEntry = (entry) =>
    Object.fromEntries(
      Object.keys(contract.components.schemas.SafeCatalogEntry.properties)
        .filter((k) => Object.hasOwn(entry, k))
        .map((k) => [k, structuredClone(entry[k])]),
    );
  const members =
    renderMembers ??
    scopedRenderMembers(authorizedClosure, selectedRoot, unavailable);
  const root = {
    snapshotId: token(),
    revisionId: selectedRoot.id,
    yaml: selectedRoot.yaml,
    schemaVersion: selectedRoot.schemaVersion,
    contentHash: selectedRoot.contentHash,
    valid: selectedRoot.valid,
    diagnostics: selectedRoot.diagnostics.map(mapScopedDiagnostic),
  };
  const components = members.components.map((member) => {
    const { reference, revision } = member;
    const item = {
      reference,
      snapshotId: token(),
      yaml: revision.yaml,
      schemaVersion: revision.schemaVersion,
      contentHash: revision.contentHash,
    };
    const named = componentSource?.(member);
    if (typeof named?.documentId === "string")
      item.source = {
        documentId: named.documentId,
        revisionId: revision.id,
        publicationId: member.publicationId ?? null,
      };
    return item;
  });
  const catalog = members.catalog.map((s) => ({
    reference: s.reference,
    requestedReferences: [...s.requestedReferences],
    catalogEntry: safeEntry(s.catalogEntry),
    metadataHash: s.metadataHash,
    adapterVersion: s.adapterVersion,
    iconIndexHash: s.iconIndexHash,
  }));
  const prefix =
    scope.type === "revision"
      ? "/api/v1"
      : scope.type === "publication"
        ? `/api/v1/publications/${scope.publicationId}`
        : `/api/v1/proposals/${scope.proposalId}`;
  const assets = members.assets.map((a) => ({
    id: a.id,
    contentType: a.contentType,
    byteLength: a.byteLength,
    contentHash: a.contentHash,
    contentUrl: `${prefix}/assets/${a.id}/content`,
  }));
  const fingerprint = {
    version: 1,
    root: [selectedRoot.documentId, selectedRoot.id, selectedRoot.contentHash],
    revisions: members.revisions
      .map((r) => ({
        documentId: r.documentId,
        revisionId: r.id,
        contentHash: r.contentHash,
        schemaVersion: r.schemaVersion,
        rendererVersion: r.rendererVersion,
        lineage: r.lineage,
        reviewBasePublicationId: r.reviewBasePublicationId,
        dependencies: r.dependencies,
        catalogSnapshots: r.catalogSnapshots,
        registrationSnapshot: r.registrationSnapshot ?? null,
        assetIds: r.assetIds,
      }))
      .sort((a, b) => canonicalMetadata(a).localeCompare(canonicalMetadata(b))),
    proofRevisions: Object.values(authorizedClosure.revisions)
      .map((r) => ({
        documentId: r.documentId,
        revisionId: r.id,
        contentHash: r.contentHash,
        lineage: r.lineage,
        dependencies: r.dependencies,
        catalogSnapshots: r.catalogSnapshots,
        registrationSnapshot: r.registrationSnapshot ?? null,
        assetIds: r.assetIds,
      }))
      .sort((a, b) => canonicalMetadata(a).localeCompare(canonicalMetadata(b))),
    publicationAuthorities: Object.values(authorizedClosure.publications)
      .map((p) => ({
        id: p.id,
        targetDocumentId: p.documentId,
        revisionDocumentId: p.revisionDocumentId,
        revisionId: p.revisionId,
        proposalId: p.proposalId,
        authorId: p.authorId,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    assets: members.assets.map((a) => ({
      id: a.id,
      contentHash: a.contentHash,
      byteLength: a.byteLength,
    })),
  };
  const model = {
    root,
    components,
    catalog,
    assets,
    rendererVersion: selectedRoot.rendererVersion,
    manifestVersion: selectedRoot.manifestVersion,
    manifestHash: `sha256:${hashMetadata(fingerprint)}`,
    closure: {
      complete: true,
      snapshotIds: [root.snapshotId, ...components.map((c) => c.snapshotId)],
      componentReferences: components.map((c) => c.reference),
      catalogReferences: catalog.map((c) => c.reference),
      assetIds: assets.map((a) => a.id),
    },
    scope: { ...scope },
  };
  // DG-301: a partial read names, by reference only, each part the reader
  // cannot read; the client draws it as not available. Never its document,
  // revision, title or content.
  if (unavailable !== null && unavailable.length > 0) {
    const seen = new Set();
    model.unavailable = unavailable
      .filter((u) => {
        const k = JSON.stringify([u.kind, u.reference]);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .map((u) => ({ reference: u.reference, kind: u.kind }))
      .sort(
        (a, b) =>
          a.kind.localeCompare(b.kind) ||
          a.reference.localeCompare(b.reference),
      );
  }
  validateManagedModel("RenderSnapshotModel", model);
  return model;
}
// Changed files use one whole-file unified hunk (DG-362: unchanged lines are
// context, changed lines "-"/"+", from the bounded edit script in
// line-diff.mjs, which falls back to replacing the changed middle past its
// caps). LF is the framing separator; an authored CR remains in its line
// payload. Explicit markers preserve missing final LF, including lone trailing
// CR and BOM. The neutral file labels carry the compared kind's extension
// (DG-136): `before.yaml`/`after.yaml` for YAML, `before.md`/`after.md` for
// Markdown. The byte cap is checked against the whole-replacement bound
// (never smaller than the line-level output) before any line is written.
function exactDiff(before, after, extension = ".yaml") {
  if (before === after) return "";
  const byteCap = 4000000;
  const countLines = (s) => {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
    return n + (s.length && !s.endsWith("\n") ? 1 : 0);
  };
  const oldCount = countLines(before),
    newCount = countLines(after);
  const h = `--- before${extension}\n+++ after${extension}\n@@ -${oldCount ? 1 : 0},${oldCount} +${newCount ? 1 : 0},${newCount} @@\n`;
  const missing = (s) =>
    s.length && !s.endsWith("\n")
      ? 1 + Buffer.byteLength("\\ No newline at end of file\n")
      : 0;
  const measured =
    Buffer.byteLength(h) +
    Buffer.byteLength(before) +
    Buffer.byteLength(after) +
    oldCount +
    newCount +
    missing(before) +
    missing(after);
  if (measured > byteCap) factFailure("read-budget-exceeded");
  const out = h + hunkBody(lineScript(before, after));
  if (out.length > 4000000 || Buffer.byteLength(out) > byteCap)
    factFailure("read-budget-exceeded");
  return out;
}
/** Safe structural summaries contain no values/private headers or arbitrary
 * authored keys. Unsupported keys coalesce at their nearest safe ancestor. */
export function compareScopedSnapshots({ submitted, base, kind }) {
  validateManagedModel("RenderSnapshotModel", submitted);
  if (base !== null) validateManagedModel("RenderSnapshotModel", base);
  const comparison = compareExactTexts({
    before: base?.root.yaml ?? null,
    after: submitted.root.yaml,
    kind,
  });
  const model = {
    baseSnapshotId: base?.root.snapshotId ?? null,
    targetSnapshotId: submitted.root.snapshotId,
    ...comparison,
  };
  validateManagedModel("SnapshotCompare", model);
  return model;
}

/**
 * Exact raw-text comparison, independent of render/artifact assembly. The
 * compared document's `kind` chooses the mode and the size bound from the
 * asset-kind registry (DG-136): `yaml` adds the bounded structural YAML
 * comparison; `text` (a Markdown document) is the exact diff alone, with
 * `semanticStatus: "unavailable"` and one `metadata` change when the texts
 * differ, and never parses either text. Without a kind the comparison is
 * `yaml` at the largest source size, as before kinds were passed.
 *
 * DG-443: in `yaml` mode each text is held to the YAML write bounds of its kind (safe-yaml.mjs
 * `yamlWriteProblem`; a catalog's take no alias) before it is parsed. A revision stored before
 * DG-64 may be past one. Past a bound `safeYaml`'s read budget shares (size, nesting, flow
 * nesting, indentation: the same numbers) the comparison is `read-budget-exceeded`, as it was;
 * past any other (keys, token length, aliases, tags, a YAML 1.1 directive) it compares as
 * unreadable YAML does: the exact diff, one `metadata` change when the texts differ,
 * `semanticStatus: "unavailable"`.
 */
export function compareExactTexts({ before, after, kind }) {
  const entry = kind === undefined ? null : assetKind(kind);
  if (kind !== undefined && !entry) factFailure();
  const mode = entry?.compare ?? "yaml",
    limit = entry?.maxBytes ?? MAX_ASSET_SOURCE_BYTES;
  // DG-554: `chart` reads as `whiteboard` does, with the wide read budget;
  // DG-584: `table` too.
  const wide = mode === "whiteboard" || mode === "chart" || mode === "table";
  if (mode !== "yaml" && mode !== "text" && !wide) factFailure();
  const absentBase = before === null;
  before ??= "";
  for (const yaml of [before, after]) {
    if (
      typeof yaml !== "string" ||
      Buffer.byteLength(yaml, "utf8") > limit ||
      Buffer.from(yaml, "utf8").toString("utf8") !== yaml
    )
      factFailure("read-budget-exceeded");
  }
  const exactYamlDiff = exactDiff(
      before,
      after,
      mode === "text" ? entry.exportExtension : ".yaml",
    ),
    changes = [];
  if (mode === "text") {
    if (exactYamlDiff)
      changes.push({
        kind: "metadata",
        path: "$",
        change: absentBase ? "added" : "changed",
      });
    return { exactYamlDiff, changes, semanticStatus: "unavailable" };
  }
  const limits =
    entry?.format === "atlas-catalog"
      ? YAML_CATALOG_WRITE_LIMITS
      : YAML_WRITE_LIMITS;
  const read = (yaml) => {
    const bound = yamlWriteProblem(yaml, limits);
    if (bound === null)
      return wide ? safeYaml(yaml, WHITEBOARD_READ_BUDGET) : safeYaml(yaml);
    if (READ_BUDGET_BOUNDS.has(bound.bound))
      factFailure("read-budget-exceeded");
    return { ok: false };
  };
  const a = read(before),
    b = read(after),
    semanticStatus = a.ok && b.ok ? "available" : "unavailable";
  if (exactYamlDiff) {
    if (!a.ok || !b.ok)
      changes.push({
        kind: "metadata",
        path: "$",
        change: absentBase ? "added" : "changed",
      });
    else {
      let work = 0;
      const emit = (path, change) => {
        if (changes.length >= 1000) factFailure("read-budget-exceeded");
        changes.push({
          kind: path.startsWith("$.nodes")
            ? "node"
            : path.startsWith("$.edges")
              ? "edge"
              : path === "$"
                ? "metadata"
                : "property",
          path,
          change,
        });
      };
      const safe = (k) =>
        /^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) &&
        !["__proto__", "prototype", "constructor"].includes(k);
      function compare(a, b, path = "$", depth = 0) {
        if (++work > 50000 || depth > 48 || path.length > 512)
          factFailure("read-budget-exceeded");
        if (Object.is(a, b)) return;
        if (a === undefined) return emit(path, "added");
        if (b === undefined) return emit(path, "removed");
        if (
          a === null ||
          b === null ||
          typeof a !== "object" ||
          typeof b !== "object" ||
          Array.isArray(a) !== Array.isArray(b)
        )
          return emit(path, "changed");
        const keys = [
          ...new Set([...Object.keys(a), ...Object.keys(b)]),
        ].sort();
        if (
          keys.some((k) =>
            Array.isArray(a) ? !/^(0|[1-9][0-9]{0,5})$/.test(k) : !safe(k),
          )
        )
          return emit(path, "changed");
        for (const k of keys)
          compare(
            Object.hasOwn(a, k) ? a[k] : undefined,
            Object.hasOwn(b, k) ? b[k] : undefined,
            Array.isArray(a) ? `${path}[${k}]` : `${path}.${k}`,
            depth + 1,
          );
      }
      compare(a.value, b.value);
      // Comments, newline styles and scalar spellings may differ semantically
      // without a structural change; the exact diff alone represents those edits.
    }
  }
  return { exactYamlDiff, changes, semanticStatus };
}
