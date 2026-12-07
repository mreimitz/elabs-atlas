---
type: "Documentation"
title: "Organization pack and open-source split"
description: "How Atlas separates a neutral core from one organization pack: the inventory, the pack seam, the neutral seed, the guard and the cut rehearsal."
tags: ["documentation", "DC-09"]
timestamp: "2026-12-07T09:37:07Z"
status: "current"
---

# Organization pack and open-source split

## Subject

How Atlas separates a neutral core from one organization pack: the inventory, the pack seam, the neutral seed, the guard and the cut rehearsal.

## Scope

**In:** The pack folder and its contract, the split inventory, the neutral seed, the forbidden-word guard and the export rehearsal.

**Out:** The new repository itself, sign-in systems other than Microsoft, and releases to production.

## Where the code lives

- `pack/`
- `scripts/pack-inventory.mjs`

## Delivered increments

### DG-345 — Open-source split 1: inventory of organization-specific files

Completed 2026-11-14. Roadmap item: [DG-345](/Roadmap/completed/DG-345-split-inventory/item.md).

**Shipped:** A checked-in inventory classifies every tracked file that mentions the organization (2894 files, 0 unclassified) as neutralize, move to pack or history; a generic script regenerates it and fails on an unclassified or stale list; the file-format audit found three real dependencies, recorded in RS-30 and taken up by DG-354.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `scripts/pack-inventory.mjs`
- `pack/<org>/split/`

### DG-346 — Open-source split 2a: pack manifest, loader, theme and product wording

Completed 2026-11-14. Roadmap item: [DG-346](/Roadmap/completed/DG-346-pack-manifest-theme-wording/item.md).

**Shipped:** Organization pack contract (pack/<id>/pack.json, schema, loader, build plugin, layering rule, ATLAS_PACK selection); theme, fonts, token table, scheme names, product wording, logo, favicon and email images read from the active pack; a neutral pack beside the organization pack; commit 65e9cee1a

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Hosted walk with the organization pack, full gate, DB suites and Docker image were not run (supervisor proof outstanding); a live start with each pack was not exercised, only both managed builds; Core still names the organization in MCP texts, release notes, the corporate theme palette and a few literals: removed by DG-351, enforced by DG-352; stored names by DG-354

**Where the code lives:**

- `server/organization-pack.mjs`
- `server/organization-pack-plugin.mjs`
- `schema/organization-pack.v1.json`
- `docs/organization-pack.md`
- `pack`

### DG-347 — Open-source split 2b: catalog seed and icon packs through the pack

Completed 2026-11-14. Roadmap item: [DG-347](/Roadmap/completed/DG-347-pack-catalog-icons/item.md).

**Shipped:** Catalog seed, vendors, curation, entry upgrade and icon sets layer from the active pack over a neutral base; base Generic entries use Lucide icons, the organization pack overrides their artwork and adds the qds entries and the product catalog; catalog and icon baselines unchanged with the organization pack. Commit 8dd1043b4.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Full gate, whole walk, all database suites, Docker image build and smoke were not run (no test supervisor reachable in this session); landed on the builder-level changed-file gate.; The changed-file gate was not repeated after a comment-only pin fix; the affected test file was rerun green.

**Where the code lives:**

- `server/pack-catalog-files.mjs`
- `src/spec/pack-layering.mjs`
- `pack/<org>/catalog`

### DG-348 — Open-source split 2c: starter content and decorations through the pack

Completed 2026-11-14. Roadmap item: [DG-348](/Roadmap/completed/DG-348-pack-starters-decorations/item.md).

**Shipped:** Starter content, example diagrams, product starters and the 16 organization decorations come from the active pack layered over the base; seeded content with the organization pack is unchanged; the local hosted start works with either pack. Commits 03c5a9377 and 70e075d8a.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Full gate, whole walk, all database suites, Docker image build and smoke were not run (no test supervisor reachable in this session); landed on the builder-level changed-file gate.; The final changed-file gate had one failing test in a file the item does not touch (story-markdown, passes alone).

**Where the code lives:**

- `server/organization-pack-starters.mjs`
- `server/organization-pack-decorations.mjs`
- `pack/<org>/workspace`

### DG-349 — Open-source split 2d: deploy parameters through the pack

Completed 2026-11-14. Roadmap item: [DG-349](/Roadmap/completed/DG-349-pack-deploy-parameters/item.md).

**Shipped:** Deploy parameters (tenant, subscription, resource names, release notes sender) are read from the active pack's deploy section; resolved values with the organization pack equal a recorded table. Commit bdf68a8bd.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Full gate, whole walk, all database suites, Docker image build and smoke were not run (no test supervisor reachable in this session); landed on the builder-level changed-file gate.

**Where the code lives:**

- `pack/<org>/deploy`
- `scripts/tests/pack-deploy.test.mjs`

### DG-350 — Open-source split 3: neutral Generic seed on Lucide icons

Completed 2026-11-14. Roadmap item: [DG-350](/Roadmap/completed/DG-350-neutral-generic-seed/item.md).

**Shipped:** The base seed (catalog, starter diagrams, icon notice) names no organization: 132 plain-named Generic entries on Lucide icons, neutral starters, and a notice listing source, version and licence per icon set. The organization pack overrides the artwork, adds its 439 entries, product catalog, 16 decorations, analytics target, design header, starters and icon records; its layered texts equal the previous ones byte for byte.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** No browser view was checked (ERD starters, illustration starter); the full gate, the whole walk and all DB suites were not run (no test supervisor reachable).; The retiring local mode with the organization pack shows the neutral starters, because a workspace file shadows a pack starter there; this ends with DG-113.; Several icon sets have no licence recorded in the repository; the notice says so and a legal review before publication is still needed.

**Where the code lives:**

- `catalog`
- `src/catalog/pack-catalog.mjs`
- `server/organization-pack-decorations.mjs`
- `scripts/tests/neutral-seed.test.mjs`
- `THIRD_PARTY_ICONS.md`

### DG-351 — Open-source split 4: neutral tests and fixtures

Completed 2026-11-14. Roadmap item: [DG-351](/Roadmap/completed/DG-351-neutral-tests/item.md).

**Shipped:** Fixtures and tests outside pack/ use base ids and neutral sample text; organization-only checks and their fixtures live in pack/<org>/checks/ and run with that pack; the changed unit tests pass under the default pack and under the neutral pack alone.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Under a pack without an illustration icon set a callout cannot be valid; the tests tolerate that refusal and a contract decision is owed. Edited browser scripts and DB suites were not run; the full gate and the walk belong to the test supervisor.

**Where the code lives:**

- `scripts/tests`
- `pack/<org>/checks`

### DG-352 — Open-source split 5: forbidden-word guard in the gate

Completed 2026-11-14. Roadmap item: [DG-352](/Roadmap/completed/DG-352-forbidden-word-guard/item.md).

**Shipped:** A gate step fails when a file outside pack/ and the history folders carries a word an organization pack declares, in its name or text; words, allowed folders, hash-pinned exceptions and ignored strings live in the pack manifest.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Binary files are not read. Thirteen pinned files (ran migrations, illustration kit and provenance files) still carry the words.

**Where the code lives:**

- `scripts/check-organization-words.mjs`
- `scripts/gate.mjs`

### DG-353 — Open-source split 6 rehearsal: neutral snapshot export

Completed 2026-11-14. Roadmap item: [DG-353](/Roadmap/completed/DG-353-cut-rehearsal/item.md).

**Shipped:** A script (scripts/export-neutral-snapshot.mjs) exports the neutral snapshot without the organization pack, the history folders and the tests that read them, and checks the export for organization words, source-inventory file hashes and secrets. The rehearsal export of 2026-11-14 (5619 files) showed words 0 with 13 pinned exemptions, hashes 0, secrets 0, install ok and pnpm gate green after the content engine build. Handoff prompts for the cut and the re-rooting are in RS-30's outputs.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Not run on the export: production build, DB suites, hosted walk, image, a browser start; they belong to the real cut (phase 6). Thirteen pinned files keep organization words in the snapshot and the neutral base has no story design, whitepaper template or showcase starters: owner decisions at the cut, follow-ups in DG-356.

**Where the code lives:**

- `scripts/export-neutral-snapshot.mjs`
- `scripts/pack-checks.mjs`
- `scripts/planning-check.mjs`

### DG-354 — Open-source split 2e: file-format vocabulary through the pack

Completed 2026-11-14. Roadmap item: [DG-354](/Roadmap/completed/DG-354-pack-dialect-vocabulary/item.md).

**Shipped:** The diagram file format and the hosted API contract name no organization. Canonical names (hints, bad-hint, marketecture) with the pack declaring its stored spellings, schemas, profile file and theme family; contract 1.8.0 resolves scheme names and style profile ids from the pack; theme.reservedNames; migration 093 adds and mirrors neutral receipt columns. With the organization pack the resolved contract enumerations and both diagram schemas are identical to before (commit 710e90d99).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Not run: full gate, walk, all DB suites, browser check of data-model drawing; the proof runs belong to the test supervisor; The organization-named receipt columns and the mirror trigger stay until DG-355

**Where the code lives:**

- `server/organization-pack-plugin.mjs`
- `src/spec/dialect/aliases.ts`
- `server/managed/managed-contract.mjs`
- `server/managed/migrations/093-neutral-catalog-receipts.sql`

### DG-356 — Open-source split: callout icons and source pins without an organization

Completed 2026-11-14. Roadmap item: [DG-356](/Roadmap/completed/DG-356-open-source-split-callout/item.md).

**Shipped:** Under a pack without an illustration icon set, a callout or feature icon is a base line icon (lucide/<name>, still required), across grammar, editor, whitepaper drawing, MCP guide and skill text; the organization theme-file pins moved from core into a organization pack check; the illustration files are worded neutrally; the neutral export leaves out the authoring evaluation scripts. Landed as 736e0ea95 (pnpm gate 380 s green under the organization; reviewer gates green under both packs).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Supervisor proof owed on merged main: --db all (eight of ten reached suites run, managed-mcp fixed in 3a121c1ec), the walk steps whitepaperWalk and documentNotesWalk, and the cost suites managed-listing-cost and managed-mcp-call-cost.

**Where the code lives:**

- Not recorded.

### DG-357 — Open-source split: neutral story design, document template and starters

Completed 2026-11-14. Roadmap item: [DG-357](/Roadmap/completed/DG-357-open-source-split-neutral-content/item.md).

**Shipped:** An installation without an organization pack gets a neutral story design (12 layouts, seven original artwork pieces), a neutral whitepaper, the three story starters and two showcase starters, all in the default component theme's colours; the seeded corporate theme and document designs read their colours from the active pack; slide line icons draw under every pack; design layering splices per piece and pack artwork wins over base pieces in dev, Vite build and managed build, with the organization byte-identical; pnpm dev stages starter content per pack. Landed as c8bf774bc (pnpm gate 385 s, neutral 323 s, eight reached DB suites green; lead design review PASS).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Supervisor proof owed on merged main: --db all (28 suites reached), the story and document walk steps under the neutral pack (storyManifestWalk and storyEditorWalk need a neutral pilot deck first), and build:managed, image:managed, smoke:managed because release design artwork now comes from the pack. The drawing kit's standalone-file fallback colours are DG-358.

**Where the code lives:**

- Not recorded.

### DG-358 — Open-source split: neutral backup colours in drawing files

Completed 2026-11-24. Roadmap item: [DG-358](/Roadmap/completed/DG-358-open-source-split-drawing-fallback/item.md).

**Shipped:** Drawing files saved under the neutral pack carry the neutral theme's backup colours; catalog drawings and the drawing command line take the active pack's colours (76f2aa50, 172c4f42). Evidence: combined proof on main 1ef8573f (task b9o5kc2ew): ATLAS_PROOF=1 gate --full green 880s (check 673s), 17-step walk green 838s, --db all 1 suite red (managed-mcp-tool-groups, DG-335 E3 tools without a group, unrelated to this item).

**Planned vs delivered:** Milestone 2 (organization pack output byte-identical) moved to DG-123 (80272961): the organization pack is not in this checkout.

**Known gaps:** Organization pack byte-identity not checked here.

**Where the code lives:**

- `public/icons/illustration-primitives/`
- `scripts/tests/`

### DG-359 — Neutral-pack test expectations

Completed 2026-11-23. Roadmap item: [DG-359](/Roadmap/completed/DG-359-neutral-pack-test-expectations/item.md).

**Shipped:** Walk steps that check the illustration palette, the pack vendor's catalog entry, the project logo, story surfaces, story decks and design counts take their expectations from the active pack; the 16 named steps ran green under the neutral pack (pnpm gate --walk --only, 515 checks, 0 failed, 562s; pnpm gate exit 0 285s on 68a28f8e)

**Planned vs delivered:** The last milestone needed no code: the 2026-11-15 and 2026-11-18 fixes already held, so 68a28f8e only records the proof

**Known gaps:** The run used a worktree with installed packages, not a fresh clone; toolbarsWalk and craftProofWalk still fail light-theme contrast (owner-accepted 2026-11-15, outside this item); the whole walk runs in tonight's supervisor proof

**Where the code lives:**

- `scripts/tests/`

### DG-392 — Pack contract 2 and the pack test kit

Completed 2026-12-02. Roadmap item: [DG-392](/Roadmap/completed/DG-392-pack-contract-2-and/item.md).

**Shipped:** Organization packs use contract 2: the atlas version range is required and checked at load, at atlas pack check and before every build step; deploy settings left the pack for deploy/azure/settings.json, and local and guard stay for source forks only. Pack checks run on the pack test kit alone, and a test compares the contract 2 schema with the docs.

**Planned vs delivered:** The loader reads contract 2 only and refuses a contract 1 pack with the steps to convert it, instead of accepting both (owner decision 2026-11-29); acceptance 1 and 4 are replaced accordingly

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-405 — Community files and a public-ready repository tree

Completed 2026-12-02. Roadmap item: [DG-405](/Roadmap/completed/DG-405-community-files-and-a/item.md).

**Shipped:** The repository is ready to be public: CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, GOVERNANCE, MAINTAINERS, SUPPORT and CODEOWNERS under .github/, a bug report form and a pull request template; questions and proposals go to GitHub Discussions (Q&A, Ideas) and bugs to issues; security reports go only through private vulnerability reporting. Run logs and hand-off notes live in the git-ignored .local/ folder, and scripts/check-public-tree.mjs (run by pnpm lint:claude) fails when such a path is tracked again. A scan of the tree and all history found no secret, internal host name or personal address in content.

**Planned vs delivered:** The feature request issue form was replaced by a link to Discussions (Ideas) once the owner switched Discussions on (2026-12-02)

**Known gaps:** Private vulnerability reporting returns 404 on a private repository; it is switched on right after the public flip (DG-406 post-flip checklist); Every commit's author and committer address is a personal one, and the removed run logs and hand-off notes remain in history; DG-406's rewrite covers only the former organization's name, so whether it also covers these is an open owner question in DG-406's log

**Where the code lives:**

- Not recorded.

### DG-406 — Rewrite git history to remove the former organization's name before going public

Completed 2026-12-07. Roadmap item: [DG-406](/Roadmap/completed/DG-406-rewrite-history-former-name/item.md).

**Shipped:** The git history on GitHub no longer carries the former organization's name in any commit message, path or text file outside the pinned files; rewritten and force-pushed on 2026-12-02 with the owner's yes, before the repository became public.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Binary files in the history (373 on 2026-12-07, mostly images) were not read for the name.; One local branch, rescue/DG-491-home, still stands on the old history and must never be pushed.

**Where the code lives:**

- Not recorded.

### DG-460 — An organization pack adds its own release entries

Completed 2026-11-29. Roadmap item: [DG-460](/Roadmap/completed/DG-460-pack-release-entries/item.md).

**Shipped:** An organization pack adds whole release entries ({ entries, texts } form of product.releaseNotes), checked like core entries, merged into About with the unnamed draft first then newest date then version, and its fixedFeedback marked fixed on first start (f061a3d6). Checks on merged main e347c732: pnpm gate --base 168c7a96 exit 0 (981 of 1167 unit tests, 973 s); the 11 reached DB suites green (managed-starter-content 60 pass, 10 pack-only skips, both new DG-459 cases ok; managed-areas, managed-auth-routes, managed-mcp-document-write, managed-mcp-document-lifecycle, managed-story-create among them). Full proof (pnpm check, --db all, walk) not run: it needs the ATLAS_PROOF mark.

**Planned vs delivered:** An unnamed draft entry always sorts first whatever its date (review change), and a pack entry replaces the core entry of the same version.

**Known gaps:** None.

**Where the code lives:**

- `server/organization-pack-plugin.mjs`
- `src/settings/release-notes.ts`

### DG-462 — Core tests pass under an organization pack

Completed 2026-12-02. Roadmap item: [DG-462](/Roadmap/completed/DG-462-core-tests-under-pack/item.md).

**Shipped:** Core unit tests pass with an organization pack other than neutral active: the MCP coverage inventory no longer reads planning/, six drawing and document tests follow the active pack, the MCP tool reference is generated and compared under the neutral pack, a slides-only story's first envelope puts hidden slides on the Backup route rt-backup, and two DB tests tolerate load; landed as 15b9b4ae and 7124c004, verified on 47b160cf under neutral and a throwaway proof pack (118 of 118 each, built and unbuilt; premise reproduced on 4da0401f; studio browser 15 of 15).

**Planned vs delivered:** Milestone 3 took the first option: the reference is pinned to the neutral pack in a child process rather than rendered per pack. Milestone 4 followed the owner decision of 2026-11-30 (backup route); upstream has no example fixtures with hidden slides, so the fork converts its own.

**Known gaps:** Whole unit suite not yet run under a non-neutral pack; command: ATLAS_PACK=<pack> pnpm test equivalent (node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/*.test.mjs with the pack's checks). The supervisor runs it with the proof pack in a quiet window and appends the result here.; Milestone 5 (load hardening) not tried under real machine load.; .claude/skills/next-wp/scripts/revert-proof.mjs:81 adds the test loader only for files under scripts/, so a revert proof of pack/*/checks cannot resolve @atlas/pack-test-kit.; src/spec/story-ops/slide-element-ops.ts:376 keeps its own seededRandomId beside the shared one.

**Where the code lives:**

- `scripts/tests/`
- `pack/neutral/checks/`
- `scripts/generate-mcp-reference.mjs`
- `server/managed/story-envelope.mjs`
- `src/spec/story-ops/`

### DG-505 — The organization's name set at setup everywhere it is shown

Completed 2026-12-01. Roadmap item: [DG-505](/Roadmap/completed/DG-505-organization-name-everywhere/item.md).

**Shipped:** The organization's name set in the setup wizard takes effect as soon as setup finishes, without a restart: the entry page's two escaped meta tags, which the print view and cover logos read, the development sign-in banner, and the self-contained published page (two escaped meta tags; byte for byte as before without names). The environment still wins; a failed read-back logs a code only and never fails setup. pnpm dev passes the stored names to its server at start. Landed as 2ef8e79a.

**Planned vs delivered:** The print view and cover logos needed no code change: they already read the entry page's meta tags, which the server now writes from the names in effect; they are proven through that meta tag, not by a print-specific check.

**Known gaps:** Another running instance picks up the new names only at its next start (the pilot runs one instance).

**Where the code lives:**

- `server/managed/setup.mjs`
- `src/viewer/html.ts`
- `server/managed/dev-identity.mjs`
