# Managed catalog compatibility

## Organization catalog upgrades

An organization pack can ship catalog upgrades that hosted catalogs seeded earlier receive once at startup: an icon-set replacement, a complete icon collection and a vendor entry (`catalog.curation`, `catalog.entryUpgrade`; see [organization pack](organization-pack.md)). Each runs in one transaction under the catalog version lock, appends an `upgrade` history record and records a receipt on `hosted_catalog_versions`. The organization pack's upgrades, with their schema numbers, receipt columns and tests, are described in the active pack's docs (`pack/<id>/docs/catalog-upgrades.md`).

## Illustration Primitives folder

Schema 33 adds a fourth, independent startup correction (DG-171, owner decision 2026-10-18): a tenant seeded before the Illustration Primitives folder shipped gains it once. The release's `illustration-primitives` vendor file is added when the tenant has no source for that vendor, and the folder's root (just before the Vendors group root) and its label are added to the tenant's hierarchy when missing. Both are inserted as text, so every other byte of the hierarchy, including comments, custom roots, labels and folders, stays as it was; a hierarchy that cannot take them by insertion alone (flow style, no Vendors group root, unreadable) keeps its text and shows the folder under Vendors. The sources, exact before/after history (action `upgrade`, no person), one new catalog version and the `illustration_primitives_v1_at` receipt commit in one transaction under the catalog version lock. A fresh tenant, which seeds the folder directly, gets only the receipt; later administrator edits survive restarts, and concurrent starts apply it once. On a tenant whose catalog was converted into Public/Catalog documents, the new vendor file becomes its own document at the next administrator's visit, like any unconverted file, while the "Folder tree" document keeps its previous published text until its next revision. `node scripts/test-managed-db.mjs --hosted-catalog-only` covers it; the text insertion is unit-tested in `scripts/tests/illustration-primitives.test.mjs`.

## Stored files past a YAML bound (DG-443)

Each startup correction (official icons, official collection, curated Generic, Illustration Primitives, release entry) checks the stored catalog file it would read against the catalog source's YAML write bounds before it parses anything. A file past one (stored before DG-64) skips only that correction: nothing is parsed or written and no receipt is set, so the correction runs again at the next start once the file is fixed, and the other corrections in the same transaction still land. The seed's result and its `catalog-seed` log event name each skipped correction (`{ upgrade, role, vendor, reason }`, never the text). The text a correction would write is held to the same bounds before anything is written (DG-445): a stored file within the bounds whose corrected text would be past one (an inserted icon taking it past the byte bound, say) skips the official icons, official collection or curated Generic correction in the same way, reported with `reason: "output"`, where a stored file past a bound is `reason: "stored"`. A stored file that is within the bounds but unreadable still fails the correction and rolls back the whole seed transaction, as before. The Illustration Primitives correction leaves a hierarchy unchanged, and sets its receipt, when inserting its folder would take the hierarchy past a bound, as it does for a hierarchy it cannot change in place; the release entry correction likewise sets its receipt without writing when appending its entry would take the vendor file past a bound. Neither reports these or runs again.

## Source compatibility

The pure adapter validates exact catalog **source files**, not per-entry documents. `catalog-entry` remains the wire content kind; `atlas-catalog-v1` identifies this independent file format. Vendor/parts files remain slug-to-fields maps, and the hierarchy remains `{version:1,folders,entries}`. Titles, folder moves and metadata do not select a vendor identity. The source descriptor is immutable in the storage contract.

This boundary implements content inspection and compiler snapshots. It performs no authorization, database lookup, current-head selection, filesystem access, import, publication or documentation fetch. A successful `canPublish` means **content validation passed**, never that policy permits publication. Managed storage/services must authorize every source, verify publication authority against its exact owning document/revision tuple, validate registration completeness under a trusted transaction, recheck pins at save/approval, and retain all snapshots atomically. No existing authored file is imported automatically.

The built-in base is the release catalog (the repository `catalog/` sources bundled into the engine at build time, DG-103) merged with the icon index; a registered source takes its slot's place and shadows the base, and a registered slot is never completed from it. The adapter exposes `builtInReferences()` and `releaseContextDescriptors()` (the slots a snapshot must establish to inspect the base). On create and save, a reference whose vendor, parts or hierarchy slot is registered is not completed from the base: the server selects the current head of every registered slot in that reference's closure, so a browser that sends `dependencySelections: []` still resolves it. A registered source the author cannot read leaves the reference to `ref-missing`.

## API

`createCatalogCompatibility({loadEngine?})` returns `inspectCatalogSources(input)`. The default engine is the private `.managed/content-engine.mjs` build. Tests may inject that same pure compiler. Engine loading failures propagate and may be retried; they do not become YAML diagnostics.

```js
const result = await inspectCatalogSources({
  sources: [
    {
      documentId: "actual-owning-document",
      revisionId: "immutable-revision",
      descriptor: {
        format: "atlas-catalog-v1",
        role: "vendor", // vendor | parts | hierarchy
        vendor: "aws", // null only for hierarchy; lucide is reserved
      },
      yamlText: "lambda: {kind: service}\r\n",
      contentHash: "<exact YAML sha256>",
      authority: { type: "direct" }, // optional; defaults to direct
      // Or: {type:"publication", publicationId:"publication-id",
      //      targetDocumentId:"registered-shared-target"}
    },
  ],
  registrationSnapshot: {
    version: 1,
    complete: true,
    generation: "trusted-policy-and-registration-snapshot-id",
    slots: [
      {
        descriptor: {
          format: "atlas-catalog-v1",
          role: "vendor",
          vendor: "aws",
        },
        documentId: "actual-owning-document",
      },
      {
        descriptor: {
          format: "atlas-catalog-v1",
          role: "parts",
          vendor: "aws",
        },
        documentId: null,
      },
      {
        descriptor: {
          format: "atlas-catalog-v1",
          role: "hierarchy",
          vendor: null,
        },
        documentId: null,
      },
    ],
  },
  requestedReferences: ["catalog/aws/lambda"],
  // Optional explicit historical renderer registry; otherwise shipped static registry.
  // iconIndex: {"aws/lambda":{path:"/icons/aws/lambda.svg",label:"Lambda",pack:"aws"}},
  // iconNames: ["aws/lambda", "lucide/box"], // array or Set
  // iconIndexHash: "<verified artifact sha256>",
});
```

A slot with `documentId:null` establishes a known absence. A missing slot establishes nothing. A registered source without supplied authorized exact bytes produces `catalog-source-unavailable`, with no document title, bytes or hidden-source diagnostic. A missing required slot produces `catalog-context-unknown`. Sources may not substitute private documents for shared registrations. Publication sources match the registration using `authority.targetDocumentId` while source pins retain the actual submitted private `documentId` and `revisionId`; the service must validate the exact publication tuple separately.

A complete snapshot covers the needed namespace/closure, rather than all tenant files. Supply vendor and parts slots for every provided/requested vendor, the icon pack supplying any part defaults, and hierarchy. Every supplied registered slot requires its matching source. Thus an inaccessible vendor overlay or hierarchy cannot disappear into a static fallback. Whole-file validation also checks the fallback context of sibling parts in supplied files. Services construct this closure before inspection; completeness is not inferred from a permission-filtered scan.

The adapter captures inputs before asynchronous engine loading, verifies every source hash, calls the existing `mergeCatalog`, and applies the existing hierarchy validation/projection. It returns:

```js
{
  version: 1, adapterVersion: "atlas-catalog-v1",
  valid: true, canPublish: true,
  diagnostics: [],
  resolved: [{
    requestedReference: "catalog/aws/lambda",
    canonicalReference: "catalog/aws/lambda",
    catalogEntry: {/* exact merged entry */},
    metadataHash: "<canonical catalog-metadata sha256>",
    sourcePins: [{role:"vendor",vendor:"aws",documentId:"...",revisionId:"...",
                  contentHash:"...",authority:{type:"direct"}}],
    iconIndexHash: "<canonical static registry sha256>",
  }],
  dependencyEntries: [{
    kind: "catalog", reference: "catalog/aws/lambda",
    catalogEntry: {/* exact merged entry */}, metadataHash: "...",
    provenance: "managed-catalog", // or builtin with an empty sourcePins array
    sourcePins: [/* complete governed source pins */], iconIndexHash: "...",
  }],
  sourceManifest: {
    version:1, adapterVersion:"atlas-catalog-v1",
    registration: {/* explicit generation and sorted slots */},
    sources: [/* sorted source pins */], iconIndexHash:"...", hash:"...",
  },
  iconIndexHash: "...",
}
```

An invalid content/context result has `valid:false`, `canPublish:false` and empty `resolved`/`dependencyEntries`; diagnostics and exact source hashes remain available. The caller retains original draft bytes. Malformed transport metadata, mismatched hashes, duplicate mappings, substituted sources and resource-limit violations throw `TypeError`. YAML errors, invalid catalog fields, entry collisions and invalid hierarchy instead produce content diagnostics. Diagnostics carry stable `code`, `severity`, source role/vendor/slug when applicable, `skipped`, and the historical local problem message. Existing `mergeCatalog.entries`/`problems` behavior and precedence are retained. Additional field-type diagnostics make malformed managed sources unpublishable without changing local projections. `catalog-icon-fallback` remains a warning for the existing generic-kind glyph fallback.

## Provenance and compilation

Canonical hierarchy names and original `legacyName` resolve to the same entry. `aliases[]` remains search metadata and never establishes a `ref:` identity. Ambiguous canonical/legacy identities are rejected before the compiler lookup is built. Diagram YAML references are never rewritten.

A part's source pins include its owning parts file, the registered vendor overlay of its icon pack, and supplied hierarchy. An ordinary vendor entry is governed by its vendor source file even if that file has no overlay for its particular icon slug. Supplied hierarchy is pinned even when the entry's placement is unchanged. An entry with no governed sources has `provenance:'builtin'`, an empty `sourcePins` list, and no fabricated document/revision UUID. Its fingerprint covers canonical `{index, names:[...sorted icon names]}`.

Pass **all** `dependencyEntries` to `inspectContent({yamlText,dependencies})`. For a part the closure includes the separate icon entry required by the compiler's actual `suppliedBy` logic, including its hierarchy legacy identity. Part metadata is not flattened or filled by a second defaults algorithm. The source-aware compiler rejects missing icon-entry closure, conflicting source pins, inconsistent icon artifact fingerprints and tampered metadata hashes. Source pins are per entry (DG-280): two independent entries in one compile may pin different revisions or publications of the same catalog source document (for example a part resolved before a catalog folder file was republished and one resolved after), and each keeps the pin it was resolved with. A document still maps to one slot and a slot to one registered target across all snapshots, and an entry and the icon entry that supplies its icon must pin the same source for every slot they share, through the whole icon chain. One immutable source revision is pinned the same way (hash and authority) everywhere. The same rule (`catalogPinsProblem`) governs one revision's stored manifest (`addManifest`) and the policy's closure traversal, so a save that keeps an older part's pin and adds a part resolved after a catalog edit is stored, published and read; every pin is still authorized on its own.

Old diagram dependency inputs and version-1 manifest hashes remain unchanged. Source-aware catalog inputs use manifest version 2, retaining `provenance`, `sourcePins` and `iconIndexHash`; they do not use the old one-document catalog metadata pin. `hashMetadata` and `canonicalMetadata` export the existing canonical JSON algorithm: sorted object keys, original array order and strings. Pure hashes are lowercase bare 64-digit SHA-256. Source input hashes accept either that representation or a single `sha256:` prefix and are normalized to bare output. Storage/API code adds its prefix once. An explicit historical icon registry must match its supplied fingerprint; historical renderer availability is the operator/storage responsibility.

## Whole-file candidate validation

For an unsaved import, new source, or private proposal, use validity-only inspection:

```js
await inspectCatalogSources({
  ...trustedRelatedSourcesAndRegistration,
  requestedReferences: [],
  candidate: {
    documentId: "actual-private-copy", // null if not yet created
    targetDocumentId: "registered-shared-source", // null only for explicit absent slot
    descriptor: { format: "atlas-catalog-v1", role: "parts", vendor: "aws" },
    yamlText: "preset: {icon: aws/lambda}\n",
    contentHash: "<exact candidate sha256>",
  },
});
```

The service verifies candidate lineage/current base and target binding. The adapter verifies that the candidate descriptor slot matches that exact registered target (including a `null` target only for an explicitly absent slot), overlays only that slot, and validates against all other required immutable sources. The candidate is not a publication authority. The result has `validationOnly:true`, empty `resolved` and `dependencyEntries`, and `sourceManifest.candidate` containing actual/null identity, target, descriptor and exact hash. The candidate's slot is excluded from governed source pins, so no fictional revision identity or catalog self-dependency is created. Missing related registered sources still block validation. Ordinary source-aware inspection requires actual bounded nonempty document/revision IDs.

## Bounds and evidence

Inputs allow at most 64 source snapshots, 2 MiB UTF-8 per source/candidate, 16 MiB total, 192 registration slots, 1,024 references with at most 1,024 characters each, and 50,000 static icons/names. IDs are at most 256 characters. Registry names and entry fields are bounded, and YAML conversion uses the existing parser with an alias-expansion ceiling of 100. Descriptor vendor validation reuses the pure hierarchy path rules and allows only a single nonreserved segment. Limits do not normalize authored bytes.

Focused Node tests exercise synthetic local/managed projection parity, CRLF/BOM/comments/trailing whitespace, inherited cross-vendor defaults, hierarchy identities, generic warnings, search aliases, registered/unavailable/unknown context, source substitution, publication provenance, candidate imports/proposals, historical pins, input capture, resource bounds, malformed private content and private-build module boundaries. Existing compatibility corpus hashes and local disk documentation/catalog regression tests remain intact. This evidence does not establish database sealing, authorization/revocation, approval atomicity, live UI, deployed historical artifacts or production readiness.

## Storage integration

Schema 3 persists this adapter's complete ordinary snapshots through `manifestFromCatalogInspection(inspection)` in `server/managed/repositories/catalog.mjs`. It changes `sourcePins` to the storage/policy `sources` field, adds `adapterVersion` to each entry, retains requested aliases and adds one hash prefix. Candidate output is never a persisted dependency manifest. The result is passed as revision input `manifest:{version:2,registrationSnapshot,catalogSnapshots}`; actual diagram pins remain in `dependencies` with explicit direct/publication authority. Immutable ordinals retain all snapshot/source array order. A publication references the complete immutable submitted revision manifest. See [managed storage](managed-storage.md#catalog-persistence-and-source-authority-schema-3) and [catalog policy facts](managed-policy.md#catalog-manifest-v2-facts) for repository signatures, guards, legacy behavior and caller responsibilities.

Registration generation/completeness and current known absence remain trusted transaction-bound service inputs. The repository validates complete persisted metadata, exact source hashes/descriptors and publication tuples; the pure policy traverses every contributing source and proves current source/audience access. Neither a successful adapter result nor raw repository invocation supplies authorization. Legacy compiler v1 hashes remain unchanged; old incomplete catalog pins fail closed in managed policy.

## Explicit immutable namespace enumeration

The factory additionally supplies pure `enumerateCatalogNamespace({namespace,sources,registrationSnapshot,iconIndexHash,iconIndex?,iconNames?,afterReference,limit,budget?})`. Every source uses the same exact descriptor/owning tuple/hash/authority contract as inspection. Limit is1–100; afterReference is null or a canonical reference in the namespace. The helper has no policy authority or global/current-source lookup. Its caller authorizes every context source before capture and rechecks them after compilation outside locks.

A ready result contains `{status:"ready",items,afterReference,exhausted,namespaceFingerprint,consumption}`. Each item contains canonicalReference, legacyReferences, SafeCatalogEntry fields, metadataHash, adapterVersion, the full trusted artifact hash, permanent sourcePins and a complete reproducible selectionContext of at most10 exact descriptor/authority tuples. Selection context is separate from permanent pins and is never truncated. Canonical ordering matches continuation comparisons; legacy aliases do not duplicate rows. Missing exact context returns `{status:"needs-context",requiredDescriptors,consumption}` with no partial items or invented absence. Invalid context/artifact/capacity throws.

Remaining budgets have finite default ceilings: sourceBytes16,777,216; parseNodes50,000; normalizedEntries10,000; work200,000; outputBytes12,000,000. Each source is at most2MiB, at most64 sources; YAML depth48 with aliases denied. Lexer/node and normalized-entry accounting occurs before complete namespace index allocation. Output accounting includes the envelope and conservatively reserved counter digits. Both ready and needs-context passes consume budgets; the caller subtracts every pass's consumption before retrying, without resetting ceilings. Full artifact identity is retained even when only the chosen namespace is normalized. B8 owns authorized current-PUBLISHED discovery and encrypted frozen cursors; GET /catalog remains cursor/limit returning CatalogEntryPage.

### B3 review corrections: context proof and actual allocation

Noncandidate inspection additionally returns internal `selectionContexts` entries containing namespace and requiredDescriptors. The proof follows icons referenced by every entry in the exact whole vendor/parts namespaces, including unused parts and recursively required context namespaces, and includes the exact hierarchy. Source preparation accepts only descriptor selections within that proof; unrelated supplied sources deny. Context authorization remains independent of the adapter-required permanent per-entry pins, which are unchanged.

Enumeration uses the shared merge's optional `normalizedIconNames` set to allocate scoped known base icons, while full iconNames remains authoritative for existence and collisions. The same base constructor adds actual known icons referenced by valid parts, including lucide, retaining exact artifact metadata/defaults. Before merge, normalizedEntries reserves scoped base names plus twice the count of nonhierarchy mapping rows: one possible managed entry and one possible required icon per row. Overlay/duplicate counts deliberately overreserve; actual allocated entries never exceed it. Work charges full artifact validation/scans, UTF8 bytes in64-byte units and name/key-sort comparison reserves, source preflight and repeated preparation, then scoped normalization/hierarchy/lookup/context processing. Tiny namespaces no longer allocate unrelated artifact entries. A zero or insufficient work budget prevents merge; ready and needs-context consumption both constrain retries.

The complete finite remaining-budget record is privately frozen before asynchronous engine loading; later caller mutations have no effect. No limits, artifact identity, selection authority or persisted manifest semantics were relaxed.
