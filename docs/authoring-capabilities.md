# Managed authoring capabilities

The existing authenticated managed `/mcp` endpoint exposes the read-only
`authoring_capabilities` tool in tool contract **1.23.0**. It works through
`tools/list` and `tools/call` in both supported protocol eras. There is no
second server and no resource-discovery requirement. Tool discovery was selected
for current-client interoperability; this change does not claim an external-client trial.

The normative response is `schema/authoring-capabilities.v1.json`, capability
contract **1.0.0**. This version is independent of MCP transport revisions,
the managed database migration version, stored asset schemas and application releases.

## Before authoring

1. Read `tools/list` from the connected deployment.
2. If `authoring_capabilities` is present, call it before choosing a workflow.
   Supply the capability contract version and every required exact version:

   ```json
   {
     "contractVersion": "1.0.0",
     "required": [
       { "category": "schema", "id": "diagram", "version": "2" },
       { "category": "kind", "id": "illustration", "version": "2" }
     ]
   }
   ```

3. Require `contractStatus: "supported"` and `canProceed: true`. Check the
   response against the normative schema. Unknown contracts or malformed responses
   stop the workflow. A `mismatch` check lists supported alternatives and upgrade
   advice; `unavailable` means a known feature is absent, and `unknown` means
   the server cannot attest to the requested feature. None permits mutation for
   that requirement. The tool itself never mutates anything.
4. Read the existing `guide` for the selected kind and `spec_schema` where
   offered. Validate content with the applicable registered validator before saving.
5. Execute through the ordinary governed handlers with their normal revision,
   ETag and authorization checks. Discovery is advisory compatibility checking,
   not a new mandatory token or permission grant on existing mutation tools.

At most 64 requirements are accepted. Matching is exact: the response's
compatibility interval is currently `[1.0.0, 1.0.0]`, and every entry lists
its supported versions explicitly. A higher semantic version is not automatically
compatible. Tool versions currently name the aggregate managed tool contract;
`inputSchemaHash` additionally fingerprints each exact registered input schema.
Refresh discovery when reconnecting, upgrading, or changing the deployment.

## What the response means

- `operations` is derived from the actual registered handlers, including their
  request byte limits, rate weights, write classifications and input schema hashes.
  Registration requires a callable handler. No roadmap inventory supplies operations.
- `entries` groups exact versions by `tool`, `kind`, `schema`, `recipe`, `profile`
  and `playback`. Every entry names the registered operations that support it.
  Diagram kinds intersect the existing implemented kind guide and the registered
  schema tool's kind enum. Asset kind schema versions come from the existing
  registry where fixed; component creation currently emits dialect `1`.
- An entry describes only its named operations. A kind having a validator does
  not grant every create, save, export or playback operation. Image and presentation
  storage support does not imply MCP authoring tools for those kinds.
- `limits.requestBytes` is the transport cap. `operations[].maxBodyBytes` includes
  the RPC envelope; `assetLimits` gives stored source-byte limits, not a builder's
  output-size allowance. Tool input schemas and service checks remain authoritative.
- `limits.imageCreate` (tool contract 1.28.0, DG-313) is present only when
  `image_create` is offered: `dataBytes` (largest decoded `data`), `urlBytes`,
  `urlTimeoutMs` and `urlRedirects` (the guarded download) and `contentTypes`
  (PNG, JPEG, WebP, SVG).
- The document front matter's `reader` key (tool contract 3.9.0, DG-377) is known
  to a server whose tool entries list `3.9.0`. It takes `article`, `reference` or
  `hub` and chooses how the Web view reads the document; the Pages view and the PDF
  do not change. Without it a document holding at least 3 directory blocks (its
  includes counted) is a hub; otherwise `solution-design`, `reference-architecture`,
  `release-notes` and `research` are references and every other kind, or no kind,
  an article. Any other value is ignored: `document_validate` reports it as a
  `not-in-enum` warning on path `reader` and the document stays valid. The `guide`
  tool's `doc` answer (`web.frontMatter`, `web.readers`, `web.hubBlocks`,
  `web.includeHeadings`) teaches the key, the directory and routes blocks (the row
  count is drawn inside the directory block, not beside its heading) and the include
  heading rules.
- `guide` points to the `guide` tool; authoring instructions and examples are not
  duplicated in the capability response.
- Absent builders, recipes, profiles and future story/step playback appear in
  `unavailable` or are unknown. Existing illustration SVG motion in the guide
  does not imply a native step controller or scene playback capability.

## Authorization and privacy

Discovery needs the same authenticated MCP connection as other tools. Its output
is deployment metadata, identical for all authenticated actors; it calls no
resource service and includes no actor, asset, document, folder or publication IDs.
It does not probe access to resources or promise a user can execute an operation.

The transport still authenticates every request. Existing handler gates and
services recheck authorization at execution, including after a discovery response
has been cached. A refusal remains a refusal; do not interpret an authorization
error as an older server or retry through a weaker path.

## Older servers and failure handling

Only an actual `tools/list` without the discovery tool permits the legacy fallback.
Use that server's exact listed input schemas and its existing `guide` and
`spec_schema` if offered. Do not infer schema versions from its release number,
recipes from generic YAML tools, or playback from a story example. Workflows that
require versioned features stop and request an upgrade. Simple legacy workflows
must independently validate against the fetched schemas and use ordinary guarded
operations. `legacyAuthoringCapabilities` preserves listed input schemas but
returns no version attestations and `canProceed: false`.

Authentication failures, timeouts, service unavailability and malformed responses
are errors, not evidence of legacy support. Retry transient reads as appropriate;
never silently fall back following these failures.

## Extension integration

Attach `authoringCapabilities` to an implemented tool definition returned by its
factory, using entries `{category, id, version}`. Supported categories besides
`tool` are `kind`, `schema`, `recipe`, `profile`, and `playback`. Tool entries are
automatically derived; extensions cannot invent handlers or extra response fields.
Identical capability identities and versions merge into a sorted union of their
registered operations. Conflicting version declarations fail rather than silently
replacing one another.

Register the factory only behind its real service gate. Capability entries then
exist only while the handler is registered. Metadata must describe implemented,
reviewed behavior, and must not contain resource identifiers. The illustration
builder integration must report inline build/validate/preview only; saving,
publishing, retained URLs and future playback need separate implemented handlers
and proof. Runtime behavior still needs dedicated service tests; attaching
metadata does not establish implementation correctness.

The enabled illustration builder advertises `atlas-legacy/1`, the opt-in
`atlas-brand/1` profile and (tool contract 4.15.0, DG-471) the line look
`atlas-line/1` as separate `profile` entries (`id` excludes `/1`, `versions`
contains `"1"`). Discovery tests compare advertised profiles against each
registered builder tool's input schema. No profile is advertised when the
builder is disabled, and an unlisted profile version fails compatibility.
From tool contract 4.17.0 (DG-472) the enabled builder also advertises the
`schema` entry `atlas-figure` version `1`: its three tools take a figure model
(`figure`, with an optional `title`) instead of a recipe `input`.

## Verification boundary

`managed-authoring-capabilities.test.mjs` checks the actual registry, optional
adapter gates, requirements, strict bounds, legacy fallback, handler consistency,
authorization after discovery and extension validation. The versioned fixture
pins operation/input-schema hashes and capability entries so registration drift
requires review. Existing managed MCP tests cover authenticated transport and
protocol eras. These focused tests are not database, browser, image, deployed
server or external-client acceptance evidence.
