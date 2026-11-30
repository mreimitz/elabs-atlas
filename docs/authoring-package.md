# Canonical Atlas authoring package

The package distributes the six focused skills, their complete Markdown references, and the dependency-free bounded illustration toolkit. It does not configure an MCP connection, collect credentials, invoke a model, or publish assets. Repository-only examples remain explicitly labeled; bundling their prose does not make fixture rebuilding, capture or external repository documentation available offline.

## Build and verify

From the Atlas checkout, with Node.js 20 or newer:

```sh
mkdir -p .local/evidence/authoring-package
node scripts/authoring-package.mjs build .local/evidence/authoring-package/package.json
node scripts/authoring-package.mjs check .local/evidence/authoring-package/package.json
node --test scripts/tests/authoring-package.test.mjs
```

Build uses exclusive creation: choose a new output filename when regenerating. `check` compares the artifact with the current canonical sources and generated adapters; a changed source or version fails until rebuilt. No package-manager installation is needed. The manifest is `mcp/authoring-package.json`: exact files, schema version, package version and dependency inventory. There are no recursive directory globs. File bytes, SHA-256 checksums and a whole-package checksum are deterministic; no timestamps, absolute paths, host configuration or environment values enter artifacts. Canonical source hashes also cover the original skill frontmatter before its description is safely JSON-quoted for YAML clients.

The artifact is a bounded JSON envelope, not an archive with arbitrary extraction paths. Only six known skill names, their references, specifically scoped toolkit modules, its schema/CLI/guide, and mechanically generated client adapters are admissible. The explicit manifest further restricts this set. Unknown schema/adapter versions, missing references, duplicate paths, size-limit violations and unbundled module dependencies fail before installation writes. Checksums detect corruption and drift, not publisher identity: use a reviewed artifact from a trusted source.

## Installation and actual client activation

Create two **dedicated distribution directories**; they are not substitutes for the clients' existing configuration/authentication homes:

```sh
mkdir -p .local/evidence/authoring-package/claude-profile .local/evidence/authoring-package/codex-profile
node scripts/authoring-package.mjs install .local/evidence/authoring-package/package.json .local/evidence/authoring-package/claude-profile
node scripts/authoring-package.mjs install .local/evidence/authoring-package/package.json .local/evidence/authoring-package/codex-profile
```

Install prints the verified absolute skill directory. `client-root` prints its enclosing release directory. Each release has this shape:

```text
<distribution-profile>/atlas-authoring/
  owner.json
  active.json                  # current and previous release IDs
  releases/<version>-<sha256>/
    package.json               # full envelope, checksums and inventory
    .claude-plugin/plugin.json # generated metadata; no hooks or connection settings
    .agents/skills/<name>/SKILL.md  # generated thin Codex adapters
    skills/<name>/SKILL.md     # canonical workflow and references
    src/illustration/authoring/*.mjs
    src/illustration/kit/*.mjs
    schema/illustration-build.v1.json
    scripts/illustration-author.mjs
    docs/illustration-authoring.md
```

Claude Code supports loading a local plugin for the session; this package uses its conventional `skills/` root and `.claude-plugin/plugin.json`. Activate with:

```sh
claude --plugin-dir "$(node scripts/authoring-package.mjs client-root .local/evidence/authoring-package/claude-profile)"
```

Use `/atlas-authoring:atlas` to invoke the entry skill. See the official [Claude plugin manifest and standard layout](https://code.claude.com/docs/en/plugins-reference).

For an unrelated project, use the bundled launcher. It resolves and verifies the current release every time, without pinning the user to an obsolete release path:

```sh
node scripts/authoring-package-launch.mjs claude .local/evidence/authoring-package/claude-profile /absolute/path/to/project
node scripts/authoring-package-launch.mjs codex .local/evidence/authoring-package/codex-profile /absolute/path/to/project
```

The same launcher and installer are bundled under `<release>/scripts`, so these launch commands also work without a checkout. The launcher from an older retained release can resolve a newer active release with the same package schema. Claude receives `--plugin-dir <active-release>` while staying in the target project. Codex receives `--cd <project>` and registers five thin adapters under that project's `.agents/skills`. These adapters read the distribution profile's `active.json` on every invocation and then load the selected canonical skill; they contain no fixed release path or copied policy. Unowned or modified skill-name collisions fail before writes. Registration never overwrites client config, credentials or other skills. Removing the distribution profile makes its project adapters unusable; they are not silently redirected elsewhere.

Use `$atlas` or `/skills` in Codex. See [Codex local skill discovery](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills). Existing MCP connection and authentication settings remain separate. After upgrade/rollback, restart through the launcher; an already running model session may retain previously read context. The low-level `codex --cd <release>` adapter remains available for dedicated authoring sessions, but is not the unrelated-project integration path.

Run actual local client discovery checks with both CLIs already installed and an existing unrelated project directory:

```sh
node scripts/authoring-package-clients.mjs .local/evidence/authoring-package/claude-profile .local/evidence/authoring-package/codex-profile /absolute/path/to/project
```

The checks distinguish three levels: Claude's package validator, Claude's actual initialization command discovery, and Codex's actual `skills/list` discovery. They register the same Codex project adapters used by the launcher, and invoke Claude with the same selected plugin directory. Neither sends a user/model turn or connects an MCP service. Codex proof state goes under the distribution profile; the client may also initialize ordinary local host state. They do not prove model activation, successful authenticated authoring, a hosted build or browser rendering. Host configuration can still influence the clients; clean package directories are not a claim of completely isolated client accounts.

## Portable toolkit

The installed entry point is `<release>/src/illustration/authoring/index.mjs`, with schema and theme versions in the bundled contract. For a standalone illustration, run:

```sh
node "$(node scripts/authoring-package.mjs client-root .local/evidence/authoring-package/codex-profile)/scripts/illustration-author.mjs" --sample analytical-engine --out .local/evidence/authoring-package/new-analytical-engine
```

The complete import closure includes the versioned authoring validator, audit, recipes, provenance and native-document adapter plus the shared pure geometry modules. No npm dependencies are required. The toolkit guide distinguishes SVG, sidecar and native illustration outputs and the limits of audit evidence. The package test executes samples from an isolated temporary install outside the repository, without repository `node_modules`.

## Upgrade, rollback and recovery

Install a newly built artifact into the same distribution profile. Content-addressed releases are never overwritten; a duplicate install validates existing bytes and preserves previous-release history. Activation changes by same-directory atomic rename of `active.json`. Roll back with:

```sh
node scripts/authoring-package.mjs rollback .local/evidence/authoring-package/claude-profile
node scripts/authoring-package.mjs rollback .local/evidence/authoring-package/codex-profile
```

Rollback parses the current pointer safely but does not require the damaged current release to pass verification. It validates the previous release before switching, and records the former current release so another rollback can roll forward. User configuration, credentials, permissions and unrelated skill files are not edited. Modified current files block ordinary launch and upgrade. Rollback to a valid prior release remains possible and retains the damaged release for diagnosis. If no valid previous release exists, preserve the user's changes and use a clean distribution profile. There is no automatic cleanup, uninstall or broad recursive deletion. Old releases and interrupted stages are retained.

A per-profile directory lock prevents cooperating installers from racing. If a process is interrupted, inspect `.install-lock`, `.stage-*` and `.active-*.json` and confirm no installer is running before manually removing only the stale lock. A release staged but not activated does not change the current selection. Partial first-time initialization is refused rather than guessed at; preserve the directory and retry in a clean profile. Atomic rename protects normal process-interruption activation; power-loss durability is not guaranteed with filesystem flushing.

Every existing path component is checked, including dangling symlinks; symlinks and hardlinked regular input files are refused. Use physical absolute paths on macOS (`/private/tmp`, not the `/tmp` or `/var` aliases). Tests use `realpath` on their newly created temporary root, never weaken the installer guard. The profile must be controlled by its owner: these checks and the cooperative lock are not protection against a hostile process concurrently replacing filesystem entries under the same OS account.

## Canonical ownership and wrapper inventory

| Artifact                                                                                 | Canonical owner / policy                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Entry, diagrams, illustrations, documents, stories, comments                             | The six `mcp/skills/<name>/SKILL.md` files. Distribution generates metadata/path adapters; never a second workflow policy.                                                                                                                                                                                                                       |
| Legacy shared references (`documents`, `kinds`, `sketches`, etc.)                        | `mcp/skills/atlas/references`. Every included Markdown file is checked, not just routing links. Inline code mentioning a repository path is an example/context, not proof the path is bundled.                                                                                                                                                   |
| Full old illustration workflow and technical craft                                       | `mcp/skills/atlas-illustrations/references/repository-authoring.md` plus sibling technical-assemblies, selection and six archetype references. Original craft, recipes, motion limits, receipts and safety were retained. Prior explicit authorization wins over the historical blanket confirmation gate.                                       |
| `.claude/skills/atlas-illustration/SKILL.md`                                             | Thin repository adapter to canonical specialist and full repository reference. Kit/fixture files remain compatibility tooling, not a second canonical renderer.                                                                                                                                                                                  |
| `.claude/skills/atlas-diagram/SKILL.md`                                                  | Thin compatibility entry. Original setup/document/whitepaper prose is preserved in the canonical diagram repository reference.                                                                                                                                                                                                                   |
| Old `.claude/skills/atlas-illustration/references`                                       | Historical compatibility copies retained untouched for existing kit consumers; canonical authoring prose now lives under `mcp/skills`. Future authoring-policy changes belong there.                                                                                                                                                             |
| `.agents/skills/atlas-diagram` and `.agents/skills/atlas-illustration` in the repository | Generated repository compatibility aliases to the canonical `.claude` thin adapters and their full canonical references. Only the two existing `SKILL.md` files are regenerated; historical kit, fixtures and unrelated skills remain untouched. The independent installed-package `.agents` adapters do not depend on these repository aliases. |
| `.agents/skills/atlas-change`, other repository commands and `.codex/agents`             | Repository engineering workflows/roles, not external authoring package content. Each `.agents/skills` entry is a generated pointer to its `.claude` skill or command.                                                                                                                                                                            |
| Personal/plugin cache copies                                                             | Deployment outputs outside this repository, never canonical inputs. No external cache was scanned or copied. This package supplies generated Claude plugin metadata and Codex adapters; no marketplace publication is performed.                                                                                                                 |
| Geometry and portable toolkit                                                            | `src/illustration/kit` and `src/illustration/authoring`, maintained by their owners. No geometry copy is invented by the packager; explicit source files are bundled verbatim.                                                                                                                                                                   |

Independent client copies could drift and silently retain old policy. Thin generated adapters preserve invocation names and change only packaging/discovery paths; this is the chosen policy. An incompatible future client needs a named, tested adapter rather than handwritten divergent prose.

## Reproduce repository compatibility aliases

The existing `.agents/skills/atlas-diagram/SKILL.md` and `.agents/skills/atlas-illustration/SKILL.md` entries preserve their invocation names and delegate to their matching canonical `.claude` adapters. Those adapters link to the complete canonical authoring references. They no longer maintain independent workflow prose.

```sh
node scripts/authoring-package-adapters.mjs generate
node scripts/authoring-package-adapters.mjs check
```

Both commands accept an optional repository root as the final argument. The generator requires both existing canonical files and both existing destination files; it creates no agent directories. It checks for symlinks/hardlinks, preflights both pairs before writes, and atomically replaces only changed instruction files while preserving file modes. No recursive copy or deletion is used. The generated source checksum makes any canonical adapter edit stale; manual alias edits also fail `check`. An unchanged generation is a no-op. If interrupted between the two replacements, rerun generation and check; the pair is not a cross-file transaction. Cooperating editors must coordinate these two paths; this is not an OS boundary against a hostile concurrent writer.

Historical kit, fixture and reference trees remain in place. Repository engineering skills and unrelated `.agents` entries are outside the fixed two-name allowlist. These aliases are repository compatibility entries, not extra distributed skills; the external package remains the same five focused skills. The repository-only generator is intentionally outside the portable runtime manifest.

The same commands also write and check the Codex workflow pointers: one `.agents/skills/<name>/SKILL.md` per `.claude/skills/<name>` (other than the two aliases above) and one `.agents/skills/source-command-<name>/SKILL.md` per `.claude/commands/<name>.md` that is not also a skill. Each pointer carries the canonical file's description and a link to it, and nothing else, so it cannot drift. After adding, renaming or removing a skill or command, run `generate` and delete any pointer whose source is gone.

## Reference and evidence boundaries

All bundled Markdown is checked for local inline links/images, reference-style definitions and HTML `href`/`src` targets. Local targets must exist in the package. External HTTP(S) and mail links remain explicit external dependencies and are recorded by the exported `references()` inventory; no remote content is fetched or implied available offline. Code fences and code spans are literal examples, not navigation. Legacy external repository links require repository access; those workflows are explicitly checkout-dependent. Anchor existence and remote URL availability are not checked.

The allowed source tree excludes workspace data, credentials/configuration, fixtures, evidence, plugin caches and arbitrary documents. An allowlist prevents accidental directory copying; reviewers must still ensure that approved source prose itself contains no private content.

Evidence belongs in `.local/evidence/authoring-package`: deterministic artifacts, complete link inventory, focused test output and client discovery output. A clean-tree rebuild, full gate, authenticated external-client task and hosted/browser proof are separate integration gates. This task does not commit changes or retire roadmap items.

## Current package evidence identity

Verified on 2026-11-01 after the storage indicator placement correction and source-pin freeze. Package version `1.0.0`, SHA-256 `bb2e9da2bd38cb81b462b8986371e170531e44a8e30b261149179c3a898e21e1`. The earlier `25b66d90682ca96e72d71faf3afe4579baee98f423d474694c79d4e4415daf28` artifact and its discovery receipts are historical, not current.

- Artifact: `.local/evidence/authoring-package/final-HF95ga/package-a.json`; independently generated `package-b.json` has identical bytes.
- Actual client discovery: `.local/evidence/authoring-package/final-HF95ga/client-phases.json`. Claude initialization commands and Codex `skills/list` each found all five skills from an unrelated temporary project after install, synthetic upgrade and rollback. Plugin validation had no warnings; user configuration/credential sentinels were preserved.
- Portable CLI samples: all three emitted SVG, sidecar and native YAML with zero diagnostics from the installed package. The installed storage sample was explicitly checked to select corrected storage recipe version two. Legacy recipe/default output compatibility remains covered by the toolkit owner's separate tests.
- Checks: 21 focused package tests pass; canonical-source stale check and both generated repository-alias checks pass.
- Scope: these are package, discovery and portable CLI proofs, not model activation, independent visual acceptance, authenticated hosted/browser proof or a full integration gate. No heavy gate was run for this refresh.

Refresh the artifact and this identity after any packaged source changes; do not relabel older discovery evidence as current.
