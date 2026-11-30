# Hosted illustration computation

The authenticated MCP tools `illustration_build`, `illustration_validate` and
`illustration_preview` accept `{input: <versioned recipe>}`. They use the same
pure toolkit as the local authoring command. See [the toolkit contract](illustration-authoring.md)
for recipes, schema and profile versions. Unknown fields, versions, recipes and
external references are refused. Recipe strings are data, never executable code.

Build returns `{ok, svg, sidecar, diagnostics, normalizedInput}`. Validate returns
`{valid, diagnostics}` after the same build and checks. Preview adds
`preview: {delivery: "inline", retained: false}` to the build result. No public
URL, retrieval token, retained preview, document or revision is created.

The existing MCP authentication and tool gate apply. The builder checks the
current session adapter before inspecting input and again after its worker exits,
before returning any drawing. The hosted API-key actor identifies its person with
`id`, deployment with `tenantId`, and key with `sessionId`/`sessionVersion`.
Revocation at the second check discards the computed result. Admission is shared
across adapter instances and credentials for the same tenant/person.

## Execution bounds

Before worker allocation, the toolkit's bounded descriptor traversal rejects
accessors, hidden properties, symbols, functions, cycles, custom prototypes and
non-JSON values without calling getters or `toJSON`. Proxies are outside the JSON
wire contract. Schema validation and normalization use that same traversal.

| Resource                                     |                Ceiling |
| -------------------------------------------- | ---------------------: |
| Recipe JSON                                  |     32,768 UTF-8 bytes |
| JSON depth / visited nodes                   |             12 / 2,048 |
| Assembly depth / parts / leaves / solids     |       3 / 24 / 12 / 80 |
| SVG / sidecar                                | 262,144 / 65,536 bytes |
| SVG elements                                 |                  4,000 |
| Complete worker reply                        |          786,432 bytes |
| Workers per process / tenant-person          |                  2 / 1 |
| Worker lifetime                              |              5 seconds |
| V8 old generation / young generation / stack |        64 / 16 / 4 MiB |

Admission fails immediately; there is no queue. The worker imports only the fixed
native toolkit and runs a fixed entry point. Callers cannot supply scripts,
modules, filesystem paths, URLs, or worker configuration. Workers have empty
inherited environment and fixed execution arguments. V8 limits are heap bounds,
not an operating-system memory sandbox or a hard process RSS ceiling.

The toolkit benchmark on Node 22/macOS arm64 measured an 80-solid example at
234,494 SVG bytes and 625 elements, with warm median 30 ms and maximum 35 ms in
seven runs. Observed process heap snapshots were 26–50 MiB; these are not peak
measurements or production guarantees. The generous five-second deadline allows
cold startup; two-worker admission limits concurrent allocation. Recheck these
budgets on the deployment CPU and under concurrent load before increasing limits.

The existing server SVG validator remains authoritative. Its refusals return
structured diagnostics; output is never sanitized into a different successful
artifact. Worker failure, overflow, timeout and cancellation terminate the worker;
capacity is released only after termination. Disconnect cancellation is explicitly
opted in for these read-only computations. Existing write tools retain their
completion and limiter behavior after a client disconnect. Transport call budgets
may answer before underlying work ends; retained work keeps its limiter slots.

## Saving and reusing a result

Use the toolkit's `illustrationDocument(result)` to wrap a successful build as
native standalone illustration YAML, including meaningful part titles and
explanations. Pass it to existing `spec_validate`, then `diagram_create`. Subsequent
`diagram_write` calls require the current etag and expected revision. Build and
preview confer no save permission and bypass no publication or review controls.
Use a saved `ws/<document-id>` reference in a Markdown diagram block for reuse.

## Runtime assembly and verification

`stageManagedRuntime` stages the native toolkit import closure under
`src/illustration/authoring` and `src/illustration/kit`. It rejects external,
Node-capability and out-of-bound imports in that closure. It stages no examples,
source instructions or test fixtures. The final `runtimeImportGraph` checks the
assembled managed entry graph, and the worker resolves its own packaged service
URL rather than a source-checkout path.

Focused checks:

```sh
node --test scripts/tests/managed-illustration-build.test.mjs scripts/tests/managed-illustration-packaging.test.mjs
node --test scripts/tests/managed-illustration-http.test.mjs
```

HTTP tests need permission to bind loopback. The credential-recheck HTTP test
uses in-memory repository rows; it does not establish PostgreSQL transaction or
real directory authentication proof. The dedicated database integration test
requires the existing disposable database harness and must be serialized with
other database work.

The selected `illustrationAuthoringWalk` uses the existing ephemeral hosted
harness: MCP validate/build/preview, native YAML save, fresh and stale revision
checks, brand neutral/chart1/chart2 computed colours on light/dark desktop and phone,
keyboard stepping and Escape reset, reduced-motion visibility, detached static SVG
export render/colour parity, document reference reuse, and legacy source invariance.
It also checks live capability discovery for all three tools and the brand profile. It creates and revokes its own API key and never writes the shared
workspace catalog. Run only after the integrated code is stable:

```sh
node scripts/tests/managed-e2e-browser.mjs --only illustrationAuthoringWalk --evidence .local/evidence/hosted-illustration-build/walk
```

The walk requires Docker PostgreSQL, managed build dependencies and Playwright
Chromium. Container image/smoke checks and the browser walk are separate from
unit and runtime-staging proof; no deployment is performed by these checks.

Run the dedicated revocation test through the serialized disposable harness:

```sh
node scripts/test-managed-db.mjs --suite managed-illustration-build
```
