# Versioned illustration authoring

This toolkit builds bounded native technical illustrations from JSON. It uses the existing native renderer, solids, token palette and file writer. It does not execute supplied code, load modules from input, call services, or implement another geometry engine. The portable module closure needs neither Node APIs nor third-party packages; the CLI alone performs local file I/O. Runtime rendering and server validation remain authoritative.

## Build a standalone asset

From the installed package or repository root, with Node 20 or newer:

```sh
node scripts/illustration-author.mjs --sample analytical-engine --out ./engine-output
node scripts/illustration-author.mjs --sample dashboard --out ./dashboard-output
node scripts/illustration-author.mjs --sample storage --out ./storage-output
node scripts/illustration-author.mjs --input ./engine-output/illustration.input.json --out ./rebuilt-output
node scripts/illustration-author.mjs --sample storage --palette ./palette.json --out ./storage-themed
node scripts/illustration-author-pack.mjs --sample storage --out ./storage-pack
```

`--palette` names a JSON file of the seven colour roles (`ink`, `ink-faint`, `paper`, `wash`, `shade`, `accent`, `accent-2`), each `#RRGGBB` in upper case, at most 1024 bytes: the backup colours the file carries (see "Backup colours" below). Without it the toolkit writes its defaults. In an Atlas repository checkout, `scripts/illustration-author-pack.mjs` takes the same arguments and, without `--palette`, passes the active organization pack's palette for the input's `themeProfile`; an explicit `--palette` wins. Under the neutral pack it writes exactly what the toolkit writes.

The output directory must be new and its parent must exist. The CLI audits before writing and refuses to overwrite an existing directory. It writes `illustration.svg`, `illustration.meta.json`, normalized `illustration.input.json`, and `illustration.yaml`. The YAML is a native standalone illustration document, produced by the existing `illustrationFile` writer. Semantic leaf parts receive titles and documentation; fins, contacts and socket walls are geometry inside those parts, not additional keyboard targets. Groups remain addressable but do not get duplicate explanatory cards. Exit codes: 0 success, 1 rejected build, 2 usage/I/O/invalid JSON. A failed write removes only the newly created output directory.

Import or save the YAML through Atlas's normal validated document flow. Writing these local files does not create a hosted document or prove hosted interaction.

## Synchronous pure API

```js
import {
  buildIllustration,
  validateBuildInput,
  illustrationDocument,
  auditIllustration,
  BUILD_SCHEMA,
  BUILD_LIMITS,
} from "./src/illustration/authoring/index.mjs";

const input = {
  schemaVersion: "atlas-illustration-build/1",
  toolkitVersion: "1.1.0",
  themeProfile: "atlas-legacy/1",
  title: "Aggregation processor",
  source: "customer-example/processor@1",
  parts: [
    {
      id: "aggregation-processor",
      recipe: "processor",
      version: 1,
      at: [0, 0, 0],
      title: "Aggregation processor",
      documentation:
        "A physical metaphor for computation, with mounted cooling fins.",
      emphasis: true,
      radius: 4,
      hover: "lift",
    },
  ],
};
const result = buildIllustration(input);
if (result.ok) {
  const nativeYaml = illustrationDocument(result);
  // result.svg, result.sidecar, result.normalizedInput are ready for the host adapter.
}
```

`buildIllustration(input, { palette })` is synchronous and never mutates JSON input; `palette` is optional (see "Backup colours"). Success is `{ok:true, svg, sidecar, normalizedInput, diagnostics:[]}`. A rejected input/build is `{ok:false, svg:null, sidecar:null, normalizedInput:null, diagnostics:[{code,path,message}]}`. No partial asset is returned. Paths use JSON-pointer-like locations; audit diagnostics use semantic part IDs. Codes include `invalid-input`, `unsupported-version`, `schema-invalid`, `duplicate-id`, `complexity-limit`, `emphasis-limit`, `overlap`, `output-limit`, `build-failed`, `invalid-palette` and `audit-<rule>`.

`validateBuildInput(input)` returns `{ok, normalizedInput, diagnostics}` without drawing. The exported [JSON schema](../schema/illustration-build.v1.json) is draft-07 and closes every object. Its ordinary schema constraints are also enforced by a dependency-free evaluator, checked against Ajv in repository tests. Additional cross-field constraints enforce unique IDs, depth, aggregate cost and one emphasis. Preflight accepts only bounded plain JSON data; accessors, functions, exotic prototypes, sparse arrays, cycles, nonfinite numbers and malformed Unicode are refused. Host adapters should parse bounded JSON before calling the API; JavaScript proxies are not a supported trust boundary.

`auditIllustration(svg, {meta: sidecar})` synchronously returns `{findings,stats}` using the pinned native audit. It is for bounded generated assets, not an unbounded public upload API. `buildIllustration` already runs it after checking output size. Hosted adapters must additionally apply the current authoritative server validator before saving or returning content.

## Input and recipe contracts

All three root versions are required and exact. `toolkitVersion` is `1.1.0` or `1.0.0`: the input shape did not change between them, so a 1.0.0 input still builds, and the normalized input and sidecar name 1.1.0. Unknown schema, toolkit, profile and recipe versions are refused; there is no silent fallback or automatic latest version. `title` is 1–160 Unicode characters and `source` is 1–512. Both exclude control characters. Each part has a caller-supplied ID matching `[A-Za-z][A-Za-z0-9_-]{0,63}`. IDs are globally unique, including groups.

Storage recipe version 2 mounts its indicator at the centre of the top circular face; the storage sample opts into version 2. Version 1 retains its original SVG bytes, including its legacy side indicator. All other recipes remain version 1. The native `discStack` primitive exposes this bounded opt-in as `indicatorFace:"top"`; its default is unchanged.

A recipe node has `id`, `recipe`, `version:1` (or `version:2` for storage) and `at:[column,row,level]`. Positions are absolute isometric half-cell/half-level coordinates between -16 and 16; native cells are 32 world pixels and levels 16 pixels. Optional title (120 characters) and documentation (1024 characters) describe that semantic part. Optional `radius` is 0–8 world pixels, default 4; body radii clamp to native dimensions and small contacts retain recipe-specific corners. Storage discs have a fixed circular radius; this parameter does not resize them. `emphasis` defaults false, `hover` defaults `none` and also permits `lift`. At most one recipe has emphasis. Existing `draw`, `flow`, `pulse` and ordered combinations are supported; no sequence controller, custom timing, scripts, raw SVG, extra colors, resize expressions or import paths are accepted.

A group is `{id, children:[...]}` with optional title/documentation. Groups do not transform coordinates, add geometry or introduce their own animation. Children and top-level nodes are sorted by ID before the native depth sort, giving byte-identical output after assembly reordering. Stable IDs retain their meaning when moved; changing a group's membership changes parent metadata, not leaf IDs. Leaf world boxes are checked even inside groups so grouping cannot hide occupied-space collisions.

| Recipe version 1 | Native construction                                            | Fixed world-pixel bounds / cost |
| ---------------- | -------------------------------------------------------------- | ------------------------------- |
| `processor`      | Carrier, seated package/heat sink, nine fins, sixteen contacts | 112 × 64 × 28; 28 solids        |
| `cartridge`      | Carrier, mounted strip, seven blocks, six contacts             | 40 × 144 × 12; 15 solids        |
| `socket-bank`    | Four open sockets with modeled walls and contact beds          | 128 × 32 × 16; 33 solids        |
| `dashboard`      | Native upright panel with bars and a trend                     | 160 × 4 × 96; 1 solid           |
| `storage`        | Four native discs around the supplied center                   | 64 × 64 × 44; 4 solids          |
| `carrier`        | Native rounded support surface                                 | 256 × 192 × 8; 1 solid          |

Only `dashboard` takes `values`, required: 2–8 finite numbers in 0–1. These are static authored values. The analytical-engine, dashboard and storage samples are physical metaphors, not claims about product internals or live telemetry. The three technical recipes were reviewed structurally against the existing skill recipes; native output equivalence covers radii 0, 4 and 8, mounting positions, emphasis and motion. That is code/geometry evidence, not visual sign-off.

## Theme compatibility

Three explicit profiles are supported: the two shaded ones below and the line look `atlas-line/1` (DG-471, below). `atlas-legacy/1` preserves all seven existing tokens and light/dark/print behavior byte-for-byte. No root marker is added and no saved SVG is rewritten. Standalone legacy dark fallbacks differ from hosted theme CSS overrides; standalone captures do not establish hosted dark-theme parity.

`atlas-brand/1` is an opt-in profile for the organization pack's brand-ui theme family. Set `themeProfile` to that value in build input. It writes the closed root marker `data-illustration-profile="atlas-brand/1"`; the authoritative SVG validator refuses unknown versions and markers on descendants. The existing inline renderer selects its palette only when that marker survives sanitization. Unmarked assets keep their old behavior.

| Native token | Brand screen mapping                |
| ------------ | ----------------------------------- |
| `ink`        | `--border-strong` neutral hairlines |
| `ink-faint`  | `--muted-foreground`                |
| `paper`      | `--card`                            |
| `wash`       | `--surface-muted`                   |
| `shade`      | `--muted`                           |
| `accent`     | `--chart-1`                         |
| `accent-2`   | `--chart-2`                         |

Native SVG still uses only its seven contract tokens. Chart variables enter through trusted runtime CSS, not unsupported variables inside the SVG. Standalone brand SVG has explicit light hex fallbacks: the values of the mapped screen tokens in the theme in use (see "Backup colours"). On screen the current light/dark chart tokens update with the surrounding theme. The emphasized brand dashboard uses chart one on its selected bar and chart two on its trend. Other recipes retain one selective emphasis and orientation shading.

Brand-profile print rendering uses the fixed light profile, independent of screen theme and print-design palette. Authored accent overrides remain effective during print; legacy print design mapping is unchanged. Canvas/viewer/export continue to use the same inline renderer. This shared path is implementation coverage, not yet proof from an actual hosted export walkthrough.

Both current themes specify `--radius-base: 0.25rem`, resolved at the canonical 16px build-time root to a default radius of 4 world pixels. A drift test checks that source value. Authors may supply a bounded radius override. Build-time geometry never reads DOM state and does not silently reshape when runtime font size or theme radius changes. A changed theme family or rounding policy needs a new explicit profile version. Unsupported profile versions and raw color properties are rejected. Local tests cover marker validation, palette selection, print output and radius defaults; native light/dark, phone and export visual proof for the new profile remains open.

### The line look (`atlas-line/1`)

`atlas-line/1` (tool contract 4.15.0) draws the same recipes in the line profile the illustration standard defines (its section "The line profile"): paper faces, one 1 px outline, a 0.5 px crease ring, the four line tones, one hero and a fitted 5:4 plate. Each recipe hands its solids to the kit's line renderer, so the sidecar's `line.solids` is the count that renderer records (the sum of the recipes' solid costs, which the build checks). Two optional root fields apply to it alone:

- `hero`: `accent-line` (the default, recorded in the normalized input), `dark-line` or `solid-accent`.
- `dense`: `true` is needed when the figure has more than 16 solids (default `false`).

The recipe with `emphasis: true` is the hero; under this profile emphasis paints nothing itself. A line input is refused with a diagnostic, never drawn differently: `profile-option` (`/hero` or `/dense` under a shaded profile), `line-recipe` (the `dashboard` recipe, which carries text and charts), `line-hero` (no recipe has `emphasis`) and `line-dense` (more than 16 solids without `dense: true`). A figure that does not fit its plate fails the build (`build-failed`). Like every hosted build, a line build must pass the line audit; the file carries no profile marker, only its sidecar names the profile. The two shaded profiles build exactly what they built before.

## Backup colours

Since toolkit 1.1.0 (DG-358) the hex fallback in every `var(--token, #hex)` of a built file is chosen by the caller. `buildIllustration(input, { palette })` takes exactly the seven roles, or (DG-471) the seven and the three line tones `ink-edge`, `ink-mid` and `ink-mark`, each `#RRGGBB` in upper case; anything else is refused with `invalid-palette`. The toolkit stays pure: it reads no pack or theme, so Atlas computes the palette from the theme in use (`src/themes/drawing-palette.mjs` in the Atlas repository) and passes it as data. For `atlas-legacy/1` that is the theme's `illustration` roles; for `atlas-brand/1` the values of the screen tokens in the table above; for `atlas-line/1` the seven roles and the theme's three line tones (`drawingFilePalette`). The hero's side tone `accent-side` is always computed from the accent. A role that names a variable is followed through the base token table, and any colour is written as six-digit hex; a hex role is kept as written. The hosted build service (and with it the MCP build tools) passes the active pack's palette. The command-line author takes one with `--palette <file.json>`; without it the file carries the toolkit's defaults, and its pack-aware entry (`scripts/illustration-author-pack.mjs`) passes the active pack's. The catalog's ready-made drawings (`public/icons/illustration-primitives/`) are stored in the toolkit's defaults and repainted with the active pack's palette wherever Atlas serves them (see the organization pack's "Icons").

Without a palette the toolkit writes its own defaults, the neutral default component theme's colours, so no organization colour is part of the toolkit. A build given the palette that toolkit 1.0.0 wrote produces that release's bytes exactly: that was checked once against the 1.0.0 `svgHash` values (DG-358 log), and a test holds the hash of every sample with its backup colours blanked, which is the same in both releases. A drawing does not yet take its fallbacks from a presentation's own theme at build time; on screen and in print the theme paints the tokens anyway.

## Provenance and compatibility

The sidecar retains the native `atlas-illustration/1` contract and adds `authoring`: schema/toolkit/profile versions, the `palette` the build wrote as fallbacks, exact recipe versions by semantic ID, `sourceHash`, `svgHash`, and `sourcePins`. `sourceHash` is SHA-256 of UTF-8 `JSON.stringify(normalizedInput)` in the documented normalizer's property order, including explicit defaults and sorted IDs. It identifies semantic build input, not original JSON whitespace/key order. `svgHash` identifies the exact UTF-8 SVG bytes. Neither includes timings, local paths, dates or environment details.

The synchronous portable SHA-256 helper serves provenance comparison only; it is **not** an authentication/signature primitive. Standard empty, abc, multi-block, Unicode and padding-boundary vectors are checked against Node crypto. Web Crypto is asynchronous, so it is not used in this synchronous API.

`sourcePins` records exact source hashes for the complete transitive authoring/native-kit runtime closure, CLI and schema, reviewed runtime integration sources, plus the authoritative native SVG contract, original audit and technical recipe sources used to prepare this immutable release snapshot. A closure traversal test rejects unpinned dependencies. No pin names a file of an organization pack: the theme files the brand profile's fallback values were taken from are pinned by that pack's own checks (DG-356), so a fork that edits its theme edits its pack only. The manifest self-record hashes its source with all 64-hex digest values zeroed, avoiding a circular hash; package checksums independently bind its exact bytes. The portable SVG-policy snapshot is byte-identical to its canonical source; the audit extraction removes only I/O and adapts the validator boundary. Drift and behavioral-parity tests fail when the canonical source changes. These snapshots do not supersede the current server policy: hosted validation can reject assets an older portable release accepted. Updating a policy snapshot requires an explicit reviewed toolkit release. Fixed v1 SVG hashes prevent silent renderer/recipe changes during upgrades; a changed output requires an explicit compatibility/version decision.

The distributable package manifest's per-file checksums serve a different purpose: integrity of installed runtime/schema/docs files. They are not recipe semantic hashes, source approval signatures, or proof of browser/hosted acceptance. Preserve saved assets and their provenance rather than rebuilding them automatically with a newer package.

## Bounds and observed measurements

Hard limits apply before rendering: 32,768 UTF-8 input bytes, raw JSON depth 12, 2,048 visited values, assembly depth 3 including leaves, 24 total semantic nodes, 12 recipe leaves, and 80 native solids by the declared recipe costs. Root/child arrays have at most 12 entries. Rendering then enforces the existing 262,144-byte/4,000-element SVG caps and a 65,536-byte compact sidecar cap. Invalid data is refused rather than simplified or truncated. No latency or peak-memory guarantee is implied.

Measurements on 2026-11-01, macOS arm64, Node v22.22.0, one first build plus seven measured warm builds, including pure audit and provenance hashing:

| Input                                                    | SVG bytes | Elements | First build | Warm median | Warm maximum |
| -------------------------------------------------------- | --------: | -------: | ----------: | ----------: | -----------: |
| Analytical engine                                        |   187,985 |      516 |    57.86 ms |    28.03 ms |     34.32 ms |
| Dashboard                                                |   149,813 |      404 |    21.88 ms |    21.32 ms |     21.87 ms |
| Storage                                                  |   192,928 |      530 |    32.04 ms |    27.79 ms |     33.16 ms |
| 80-solid stress, radius 8 and negative/extreme positions |   234,494 |      625 |    30.19 ms |    29.96 ms |     34.60 ms |

A subsequent opt-in brand-profile run on the same machine observed warm medians of 32.21 ms (engine), 24.59 ms (dashboard), 31.80 ms (storage), and 34.85 ms (80-solid stress); maxima were 35.74, 28.39, 36.23 and 38.88 ms. Brand SVG sizes were 188,027, 149,860, 192,970 and 234,536 bytes, respectively, with unchanged element counts. These are separate observed runs, not latency commitments or a strict comparison under controlled load.

Single default recipes initially measured about 40 KB (cartridge), 59 KB (processor), and 75 KB (socket bank). The 80-solid cap accommodates the representative detailed assemblies while the measured stress case leaves about 27 KB below the native SVG cap. The byte cap remains the final authority for other combinations. Low semantic-node/depth limits prevent nested sorting/traversal amplification beyond these tested cases. Process heap snapshots during the benchmark ranged 26–50 MiB; these are not peak-memory measurements. Host worker concurrency, timeout and memory policies require independent load/worker evidence.

## Verification scope

Repository focused commands (tests are not required in the installed runtime package):

```sh
node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/illustration-authoring*.test.mjs
```

Coverage includes normalized determinism, reordered assemblies, stable semantic references, version/schema/unsupported-color failures, bounds, standalone dependency closure, immutable v1 SVG baselines, recipe equivalence, source hash/drift parity, full original audit including current upload validation, CLI refusal/round-trip and native YAML semantics. The portable core and CLI can run from a temporary installation without repository imports or node_modules.

The acceptance evidence of 2026-12-19 (the repository's finding `docs/findings/2026-12-19-illustration-toolkit-acceptance.md`, not shipped in the package) covers all three samples built from an installed package outside the checkout: light and dark at 1280 and 390 px and 4× joints, reviewed by a separate reviewer agent (no blocking finding), with receipts bound to each SVG and input hash; it supersedes the 2026-11-01 engine receipt, whose SVG later toolkit changes replaced. Browser keyboard reach, every declared part visited, no decorative stop and Escape reset are proven on the hosted canvas by the walk step `illustrationAuthoringWalk`; hosted save, preview, theme, reduced motion, phone and static SVG export by the same step, and the other surfaces by the line-illustration walk. Still not proven here: a person's review of the shots (pilot acceptance) and hosted concurrent peak-memory/latency behavior (the hosted builder). Node or DOM tests do not substitute for browser proofs. Reveal/step sequence playback remains outside this toolkit; static SVG contains all geometry and does not require playback.
