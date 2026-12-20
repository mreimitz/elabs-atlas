# Managed content compatibility

This is an executable local compatibility baseline for managed persistence and publication.
It does not implement storage, authorization, browser rendering, cloud deployment, or recovery.
The existing TypeScript spec engine remains authoritative. No existing local API, compiler,
workspace file, or catalog file is changed by this adapter.

## Version boundaries

| Identity                                   | Current scope                                                  | Compatibility rule                                                                                                                                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authored diagram YAML dialect              | Reads `"0"`, `"1"` and `"2"`; writes explicitly upgraded `"1"` | Dialect 0 remains readable and receives an informational deprecation diagnostic. Dialect 2 (v1 plus root `kind`) is read, never rewritten by the default preview, and never downgraded. Preview upgrade before saving a new revision. |
| Managed HTTP API                           | `/api/v1` target contract                                      | Version independently of YAML. See [managed-platform-contract.md](managed-platform-contract.md).                                                                                                                                      |
| Content inspection and dependency manifest | Result `version: 1`; manifest `version: 1`                     | Persist the manifest version with immutable content. Unknown future manifest formats must not be silently reinterpreted.                                                                                                              |
| Database schema                            | Owned by persistence migrations                                | Expand/contract database changes independently of content dialect and API revisions. A database rollback must not erase saved content.                                                                                                |
| Application/renderer release               | Recorded by deployment and publication                         | Current source compiler and its generated Node bundle are covered. A prior deployed binary has **not** been tested here.                                                                                                              |

The release goal is a current/previous application compatibility window. This baseline proves
current compiler behavior for the frozen corpus only. Before promotion or rollback, run the
same corpus and managed API contracts against the exact candidate and previous application
artifacts. Record commit/image IDs and results. Do not infer prior-binary compatibility from
the fact that the current compiler reads the legacy dialect.

Dialect 1 is an additive superset of 0, and dialect 2 is v1 plus the root `kind`
(`architecture`, `marketecture`, `process`, `sequence`, `erd`, `tree`). The managed profile
reads all three (`compatibility.readableDialects` is `["0","1","2"]`) while the write dialect
stays `"1"`. The default preview does not touch a dialect 2 file: it returns the original text
with `reason: "unsupported-version"`. The only path to dialect 2 is the explicit
`upgradeText(text, {kind:true})` (`pnpm dialect:upgrade --kind`), which is also a dry run on
the text and a no-op when repeated. The only supported automatic dialect migration changes
the root version and a matching first-line YAML schema modeline. Custom `icon:` syntax is still
supported; this adapter does not run the separate reference-first migration or introduce a
new deprecation of that syntax. Unknown properties retain the existing compiler severity.

## Runtime interface

Build the private Node engine with `node scripts/build-managed-engine.mjs`. It writes
`.managed/content-engine.mjs`, outside public `dist`. It builds into a private folder beside the engine and
renames the result over it, so a server starting while another process rebuilds reads the old or the new engine,
never a missing file; a failed build removes the engine it found at its start, but not one another build
renamed in meanwhile (DG-597). The build uses the existing Vite build
API with configuration/environment/public-asset loading disabled and bundles the existing
React-free TypeScript compiler and published dependencies. Production imports plain ESM;
it does not start or import Vite at runtime. The build rejects authored workspace/catalog,
fixture, and developer modules. Package/image integration belongs to the managed runtime.

```js
import {
  inspectContent,
  previewUpgrade,
  hashContent,
  createContentCompatibility,
} from "../server/managed/content-compatibility.mjs";

const result = await inspectContent({
  kind: "diagram", // or "component"; always pass the stored document kind
  yamlText: exactAuthoredText,
  dependencies: [
    {
      kind: "diagram",
      reference: "ws/components/Storage",
      documentId: "immutable-document-id",
      revisionId: "immutable-revision-id",
      yamlText: exactDependencyText,
    },
    {
      kind: "catalog",
      reference: "catalog/aws/rds",
      documentId: "immutable-catalog-document-id",
      revisionId: "immutable-catalog-revision-id",
      catalogEntry: {
        name: "aws/rds",
        vendor: "aws",
        label: "Pinned RDS",
        icon: "aws/rds",
        kind: "datastore",
      },
    },
  ],
});
```

`inspectContent` returns `version`, `kind`, the unchanged `yamlText`, lowercase SHA-256 `contentHash`,
authored `dialectVersion` or null, `supported`, `status` (`valid`, `invalid`, `unsupported`),
`ok`, `canPublish`, positioned `issues`, compiled `spec` and `view`, `dependencyManifest`,
and the compiler's `compatibility.currentDialect/readableDialects`.
A stored `kind: "catalog-entry"` receives `status: "unvalidated"`, retained text/hash,
`unsupported-content-kind`, and `canPublish:false`; it is never passed to the diagram
validator. Diagram and component kinds share the existing diagram dialect; kind defaults to
`diagram` only for callers inspecting known diagram text. The storage adapter must explicitly
pass the stored kind. A dedicated catalog YAML adapter remains required before catalog
publication: the contract must first settle single-entry versus vendor/parts-file source
shape, then reuse the existing pure `src/catalog/catalog-merge.ts` validator. Catalog
**dependency metadata** is supported now; this is distinct from authoring catalog entry YAML.
Unknown managed kinds throw `TypeError`.

Compiler errors preserve their original codes, ranges and severities. Additional dependency
issues use `stage: "dependency"` and a normalized `reference`; their ranges refer to that
snapshot's source, not the root text. Legacy root content receives `deprecated-dialect`.
A parser exception such as a recursive YAML alias becomes `content-unreadable`, with retained
text and publication disabled. (A hosted write refuses such text first, 422 `invalid-content`, when it is past a YAML resource bound: `docs/managed-storage.md`.) Malformed transport metadata throws `TypeError`.

`canPublish` is a **content gate only**. It does not authorize a save, approval, publication,
download, or access to a dependency. The service must independently enforce current policy,
preconditions, private-draft rules, and transactional publication. Invalid or unsupported
text may be retained as a private draft; this result never grants shared publication.

The caller supplies every authorized, immutable direct and transitive dependency snapshot.
The adapter never reads files, queries the network, or falls back to the current catalog.
It resolves missing diagram references as terminal missing snapshots through the existing
resolver. It also validates every supplied diagram independently because the interactive
compiler intentionally keeps some descendant failures local. Missing, newer, malformed,
cyclic, or invalid descendants therefore block publication. Existing component depth and
expansion limits remain the compiler's limits.

The factory accepts `createContentCompatibility({loadEngine})` for explicit engine loading.
The loader must supply the exports from `server/managed/content-engine-entry.ts`.
Loading failures propagate and can retry; they are not reported as malformed drafts.
Inputs are captured before asynchronous loading, avoiding changes from a caller mutating
dependency objects during the operation. Inspection stores no cache of authored content.

## Immutable dependency manifests

Each entry is `{kind, reference, documentId, revisionId, contentHash}`. All supplied snapshots
are included, including an unused pin; the caller should supply the exact closure rather than
an ambient catalog. This deliberately conservative manifest never hides a provided dependency
from policy checks. An invalid unused diagram pin also blocks publication.

Diagram references use the existing dialect's normalization: `ws/Team/Leaf`, `.yml`, and
`.yaml` normalize to `ws/Team/Leaf.yaml`. Case and Unicode remain authored. Duplicate
normalized references are rejected. Catalog references are exact `catalog/<name>`;
catalog names and optional legacy aliases must be unique across the supplied snapshot.
Documents and revisions are mandatory opaque IDs, never paths or modification times.

Diagram `contentHash` is SHA-256 of the exact UTF-8 YAML text. No whitespace/newline,
comments, BOM, or Unicode normalization occurs. UTF-16 strings that cannot round-trip to
UTF-8 are rejected. Catalog dependency hashes cover the resolved historical `catalogEntry`
as canonical JSON version 1: recursively sorted object keys, original array order and
string values, finite numbers, and no undefined or non-JSON values. This is a **resolved
metadata hash**, not a raw catalog YAML hash; persistence must separately retain/hash the
original catalog YAML revision. Explicitly absent and null metadata are distinct.

Manifest entries sort lexically by normalized reference using code-unit ordering. The
manifest hash is SHA-256 of canonical JSON `{version:1,entries}` excluding its own `hash`.
It changes when a pin's document/revision identity or content changes, while caller ordering
and object insertion ordering do not affect it. Pinning the same bytes under a new revision
still changes manifest identity. Store the immutable manifest with **every** revision,
including private drafts and restored revisions. Publication must validate its full closure
and reauthorize document IDs in the manifest; it must not resolve historical paths to current
content. The storage layer must verify the IDs and hashes against actual saved revisions.

## Pure migration preview

`await previewUpgrade(yamlText)` returns the existing `upgradeText` result (`text`, `from`,
`changed`, `lines`, optional `reason`) plus `originalText`, `originalHash`, `contentHash`,
`targetDialect`, `version:1`, and `dryRun:true`. It performs no persisted write. Syntax errors,
unsupported/newer versions, and unsafe edits return the original text unchanged with a reason.
Applying a reviewed changed preview is a separate authorized save that appends a revision;
never rewrite originals, history, proposals, or approved publication snapshots. Repeating an
applied version upgrade is a no-op and must not create a redundant content revision.

## Frozen corpus and evidence scope

`scripts/fixtures/managed-compatibility/corpus.json` records frozen byte hashes and expected
compiler behavior for twenty synthetic root cases. Separate service/storage snapshots provide
nested diagram and catalog references. Fixtures are frozen bytes: never regenerate them from
current output; a disagreement between current code and a frozen expectation is a finding.
Coverage by category:

| Category               | Fixtures                                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Dialect 0 and 1        | `legacy.yaml`, `legacy-crlf.yaml`, `current.yaml`                                                                             |
| Dialect 2, every kind  | `v2-architecture`, `v2-sequence`, `v2-marketecture`, `v2-process`, `v2-tree`, `v2-erd`; `v2-no-kind` defaults to architecture |
| Components, references | `v1-component.yaml`, `composed.yaml`, `v2-composed.yaml` (pinned `ws/` and `catalog/` closure)                                |
| Comments, formatting   | trailing bytes and Unicode in `current.yaml`, CRLF, inline and footer comments in `v2-architecture.yaml`                      |
| Stories, visual        | `story-visual.yaml` (v1), `v2-architecture.yaml` (v2)                                                                         |
| Malformed or invalid   | `malformed.yaml.txt`, `v2-malformed.yaml.txt`, `invalid.yaml`, `v2-invalid-kind.yaml`, `v2-not-for-kind.yaml`                 |
| Newer than supported   | `newer.yaml` (`diagram: "99"`): retained, `unsupported-version`, never downgraded                                             |

`scripts/tests/compat-corpus-kinds.test.mjs` asserts that every kind in `DIAGRAM_KINDS` has a
valid dialect 2 fixture that compiles to that kind (adding a kind fails the test until a frozen
fixture exists), that dialect 2 and unreadable or newer content are retained with a positioned
error and never rewritten, that the `{kind:true}` upgrade is a dry run that preserves the
drawing and comments, and that repeating it, or the default v0 to v1 upgrade, is a no-op.
Existing content is not rewritten in storage by any of these paths.

Dialect 2 cases also record the expected compiled `kind` (null when the file writes none). Cases include comments, Unicode, trailing whitespace
and newlines, Markdown scalar content, LF/CRLF, legacy modelines, components, expanded/dotted
references, story edge narration, visual metadata, syntax errors, semantic errors, and newer
unsupported YAML. They contain no employee/customer data.

Run `node --test scripts/tests/managed-compatibility.test.mjs`. Tests build the actual private
engine into a temporary directory, compare corpus compilation with the unchanged source
engine, execute plain Node without a Vite runtime, assert expected semantic graph/story values,
check exact hashes and no fixture writes, prove migration byte preservation/idempotence,
exercise missing transitive pins and alias ambiguity, and check snapshot capture/hash semantics.
Trailing-byte fixtures are intentionally not formatter-normalized.

### Corpus runner

`pnpm compat:corpus` (`scripts/compat-corpus.mjs`) runs every frozen case through an engine and
exits non-zero on any regression, with one line per failed expectation. CI runs it as the separate
`compat-corpus` job. It is read-only. Options:

- `--json` prints a machine-readable summary (`ok`, `total`, `failed`, per-fixture `failures`).
- `--engine <path>` checks a previously built engine bundle (`content-engine.mjs`, as produced by
  `scripts/build-managed-engine.mjs`) instead of building the current source.
- `--corpus <dir>` uses another corpus directory (used by the runner's own tests).
- `--previous <git-ref>` checks whether that commit (the release that serves now, before a new one is deployed)
  can read the current corpus; see "Previous version" below. It cannot be combined with
  `--engine` or `--update`.
- `--update` regenerates the case expectations in `corpus.json` from the engine. It refuses to run
  when `CI` is set. Review the diff: a changed expectation is an intentional compatibility break.

Per fixture it checks: frozen byte hash, parse/validate status and dialect, node/edge graph,
diagnostic codes, that error diagnostics carry source ranges, exact source preservation in the
inspection result, and dry-run upgrade behavior (original text untouched, `dryRun`, and
`upgrade(upgrade(x)) == upgrade(x)` with no second change). It proves the engine under test still
reads and previews everything the corpus froze. It does not prove rendering or storage behavior.

### Previous version (DG-61)

A rollback switches the application back while the documents the new version saved stay in the
database, so the previous version must read them. `pnpm compat:corpus --previous <git-ref>` builds
that commit from git in a throwaway directory (`git archive`; this checkout's `node_modules` when
the lockfile, `package.json` and `patches/` are the same, otherwise a frozen-lockfile install), runs
its own engine build, and reads every current corpus fixture through that commit's own adapter
(`server/managed/content-compatibility.mjs`) and engine. Nothing in the checkout is written and the
directory is removed afterwards. It fails (exit 1) when the previous version throws, does not keep
the exact source text, reports an error without a source location, previews an upgrade that is not
a dry run or not idempotent, or reads a document this version reads as valid with other nodes or
edges. A document the previous version reads as not valid while this version reads it is listed
("shown as unreadable, text kept") and does not fail: after a rollback it would show as unreadable
until the new version returns, and its text stays intact. Exit 2 when the ref is unknown or the
build fails.

It proves what the corpus covers, through the previous version's content engine only: not the
previous application's database schema (a release with a migration cannot be undone by
switching, `docs/managed-deployment.md`), its routes or its rendering. The release command runs it
against the previous published release (`.claude/commands/release.md`, step 0); nothing runs it
automatically.

This does not prove visual layout/rendering, editor quick-fix UI, the previous application's
routes and schema, database durability, concurrent publication, external identity, Azure readiness,
backup restore, or cloud rollout. Those need their respective integration evidence.

## Raw authoring comparison

`compareExactTexts({before,after})` in snapshot-assembly exposes the existing bounded lexical diff and safe semantic result independently of render assembly. `before` may be null only to represent the existing absent-base comparison. compareScopedSnapshots keeps its complete render-model validation before delegation. Authorized invalid private drafts therefore remain comparable without requiring render artifact availability or render-only capacity; failed semantic parsing remains explicitly unavailable.
