---
type: "Research Output"
title: "Contract draft B: pack contract 2"
description: "Proposal, not a current contract: pack contract 2 as a diff against contract 1. Deployment settings leave the pack, the fork-only keys stay for source forks, a pack declares the Atlas range it works with, and a supported test kit replaces the pack checks' direct imports from the core."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Contract draft B: pack contract 2

Status: proposal for owner review. `schema/organization-pack.v1.json` and `docs/organization-pack.md` are unchanged and stay the current contract. Fixture: `scripts/tests/fixtures/pack-contract-2/acme/`.

## Where Atlas is today

- Contract 1 is the only contract: `"contract": 1`, accepted range `{ current: 1, oldest: 1 }` in `server/organization-pack.mjs`. A pack cannot say which Atlas it works with.
- The pack carries three kinds of content in one file: what the product looks and reads like (brand, theme, wording, catalog, icons, starters, decorations, dialect, guidance), where one organization deploys it (`deploy.*`), and how a source fork is developed and guarded (`local.*`, `guard.*`, plus `fork.json` beside the pack).
- The pack's own checks (`pack/<id>/checks/`) import from the core by relative path. Counted on 2026-11-21: the neutral pack has 9 check files, the first-edition pack 150, together 101 distinct import rows, plus about 20 source modules the first-edition checks load through the test server and direct file reads of the core by relative URL.
- The documentation and the code disagree in three places (`signIn.directoryLabel` and `tenantId` are documented but not accepted; `deploy.expectations` is a path, not an object; `catalog.placement` is missing from the field table). Contract 2 is the moment to settle them.

## The diff against contract 1

| Key or thing            | Contract 1                                   | Contract 2                                                                 |
| ----------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| `contract`              | `1`                                          | `2`                                                                        |
| `atlas`                 | does not exist                               | **New, required.** The Atlas versions the pack works with, as a range: `">=1.0.0 <2.0.0"`. |
| `id`, `organization`, `product`, `theme`, `brand`, `catalog`, `icons`, `starters`, `decorations`, `dialect`, `guidance` | as documented | **Unchanged.** `catalog.placement` is added to the documented table (already accepted by the code). |
| `deploy.settings`       | Path to a JSON file with Azure names, repository and sign-in label | **Removed from the pack.** Moves to the edition repository's `deploy/<target>/` folder (contract C). |
| `deploy.expectations`   | Path to a JSON file a core test reads        | **Removed from the pack.** The checks move to the edition repository with the settings. |
| `signIn.accountLabel`   | Inside `deploy.settings`                     | Moves to `product.wording` (`signIn.accountLabel`); it is wording, not deployment. |
| `local.*`               | 14 keys: ports, container and project names  | **Source forks only.** Read when Atlas runs from a source checkout; ignored by `atlas build` and refused by `atlas pack check --edition`. |
| `guard.*`               | Word list for the organization-words check   | **Source forks only**, same rule.                                          |
| `fork.json`             | Beside the pack; names the upstream commit   | **Source forks only.** An edition has `atlas.edition.json` instead (contract C). |
| Pack checks             | Import anything from the core by relative path | Import only from the **pack test kit** (B4).                             |

A contract 1 pack keeps loading for as long as contract A's upgrade guarantee says (at least one major version). Loading it prints one notice per removed key that is present.

### B1. The declared range

- `atlas` is a range in the common semantic-version notation. The loader compares it with the running Atlas version and refuses the pack with a message that names both: `Pack "acme" declares Atlas >=1.0.0 <2.0.0; this is Atlas 2.1.0.`
- An `edge` or release-candidate build satisfies a range if its base version does.
- The range is copied into the image label `org.atlas.edition.atlas-range` at build time (contract C).

### B2. What moved and where it lands

| Was in the pack                         | Lands in                                                       |
| --------------------------------------- | -------------------------------------------------------------- |
| `azure.*` names                         | `deploy/azure/settings.json` in the edition repository         |
| `repository.{slug,branch}`              | Gone: the edition repository is the repository                 |
| `azure.decommissionedHosts`, `hostNote` | `deploy/azure/settings.json`                                   |
| `deploy.expectations` and its test      | `deploy/azure/checks/` in the edition repository               |

The core keeps no reader for these keys under contract 2. `scripts/pack-value.mjs`, `server/pack-deploy.mjs`, the release command and the local Entra start script read the deploy folder through the deploy kit instead.

### B3. Rules that do not change

The five rules of contract 1 stay word for word: layering over the neutral pack, stable identifiers, the core names no organization, no logic in a pack, and the contract is versioned.

### B4. The pack test kit

What the checks import today, grouped by what they need it for:

| Need                                   | Imported today from                                                                                              | Files that use it |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------- |
| A test server that loads source modules | `scripts/tests/helpers/vite-server.mjs`                                                                         | 44 (both packs)   |
| Dialect fixtures                       | `scripts/tests/helpers/dialect-fixtures.mjs`                                                                     | 41                |
| The active pack, icon index, browser pack data | `server/organization-pack-plugin.mjs`, `server/organization-pack.mjs`                                    | 28 and 18         |
| A layered workspace on disk            | `scripts/tests/helpers/layered-workspace.mjs`                                                                    | 20                |
| Story template and compile             | `server/managed/story-template.mjs`, `server/managed/story-compile.mjs`                                          | 18 and 15         |
| The production build and its output    | `scripts/build-managed.mjs`, `.managed/content-engine.mjs`                                                       | 10 and 1          |
| Content compatibility, starter seeding | `server/managed/content-compatibility.mjs`, `server/managed/starter-seed.mjs`                                    | 8 and 7           |
| Release design helper                  | `scripts/tests/helpers/release-design.mjs`                                                                       | 7                 |
| Theme resolution and CSS               | `src/themes/corporate/corporate-theme.mjs`, `src/spec/theme-resolution.mjs`, `src/spec/theme-css.mjs`            | 6, 4, 4           |
| Catalog files, decorations, table diagrams | `server/pack-catalog-files.mjs`, `server/organization-pack-decorations.mjs`, `server/tables-and-keys-erd.mjs` | 6, 5, 3           |
| Deploy settings                        | `server/pack-deploy.mjs`                                                                                         | 1 (leaves with B2) |

The supported surface, one import path (`@atlas/pack-test-kit`, resolved inside the builder image to `/app/test-kit/`):

| Export                   | Gives a pack check                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `loadPack()`             | The active pack, resolved and layered, as the build sees it.                                         |
| `packFile(path)`         | A file of the pack or, layered, of the neutral pack.                                                 |
| `testServer()`           | A test server; `load(name)` returns a **named** core module from a published list, not any path.     |
| `icons()`                | The layered icon index and one icon file.                                                            |
| `theme()`                | Resolved tokens and the CSS for a scheme.                                                            |
| `catalog()`              | The pack's catalog files as the server reads them.                                                   |
| `dialectFixtures()`      | The dialect fixtures.                                                                                |
| `workspace(files)`       | A throwaway layered workspace on disk.                                                               |
| `story()`                | Story template and compile for a document of the pack.                                               |
| `compatibility()`        | The content-compatibility check and the starter-seed dry run.                                        |
| `build()`                | The production build for the pack and a reader for its output.                                       |

Rules: the kit follows semantic versioning with Atlas; a removal needs a major version; anything not exported is private, and a check that reaches past the kit fails `atlas pack check` with the offending import named. The published module list of `testServer().load` starts with the about 20 modules the first-edition checks load today.

### B5. The reference pack

`scripts/tests/fixtures/pack-contract-2/acme/` is a fictional organization ("Acme Cartography") with the smallest pack that builds: identity, wording, theme schemes, three brand files. `pack.json` is its contract 1 form; `pack.contract-2.json` is the same pack under this proposal. Observed on 2026-11-21: an image built from the builder image of spike S1 and the contract 1 form, with no other input, finished with exit 0 in 181 s and logged `Organization pack "acme" active`. The contract 2 form cannot build until a release reads `atlas`.

## Options compared

**Where the fork-only keys go.**

| Option                                                         | For                                                             | Against                                                        |
| -------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------- |
| 1. Keep `local.*` and `guard.*` in the pack, fork-only (chosen) | Source forks keep working unchanged; one file.                  | The pack schema keeps keys an edition must not use.            |
| 2. Move them to `fork.json`                                    | The pack is purely product content.                             | Every existing fork edits two files; no benefit to editions.   |

**How pack checks reach the core.**

| Option                                             | For                                                         | Against                                                              |
| -------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| 1. A named test kit (chosen)                       | The core can refactor; a break is a visible contract change. | The first kit must cover 101 import rows; the first-edition checks need a rewrite of their imports. |
| 2. Keep relative imports, freeze the paths         | No work now.                                                | Every moved file in the core breaks an edition; nothing is promised. |
| 3. Editions carry no checks; the core tests packs  | Smallest surface.                                           | 150 first-edition checks exist because the pack's content needs them.         |

## Acceptance criteria

1. The loader accepts contracts 1 and 2; a contract 2 pack without `atlas`, or with `deploy`, fails with a message naming the key.
2. A pack whose range excludes the running version is refused at build and at `atlas pack check`, with both versions in the message.
3. The `acme` contract 2 fixture passes `atlas pack check` and `atlas build` in the builder image with no network.
4. A contract 1 pack still builds and prints one notice per removed key.
5. `grep` over a pack's checks finds no import outside the kit; `atlas pack check` fails on one.
6. The neutral pack's 9 check files run on the kit alone.
7. The first-edition pack's checks run on the kit alone after its conversion (the conversion itself is work in that repository, flagged, not done here).
8. The documentation and the schema agree on every key; a test compares the field table with the schema.

## Open questions

1. `signIn.accountLabel`: wording key, or does it belong to the identity provider's configuration (contract D)?
2. Does the kit's `testServer().load` list start with all of the about 20 modules the first-edition checks use, or should some of those checks move into the core instead?
3. How long does contract 1 load after contract 2 ships: one major version (proposed) or a fixed date?
4. Should a pack be able to declare a minimum render-service version too? Not needed today.
5. The first-edition pack's conversion needs changes in its own repository; who does them and when is the owner's call. Nothing was written to that repository in this phase.

# Citations

- Contract 1: `schema/organization-pack.v1.json`, `docs/organization-pack.md`, `server/organization-pack.mjs`.
- Deployment keys and their readers: `server/pack-deploy.mjs`, `scripts/pack-value.mjs`, `scripts/tests/pack-deploy.test.mjs`, `.claude/commands/release.md`.
- Fork-only keys: `server/local-settings.mjs`, `scripts/check-organization-words.mjs`, `schema/fork-declaration.v1.json`.
- Pack checks: `scripts/pack-checks.mjs`, `pack/neutral/checks/`, `scripts/tests/helpers/`.
- Reference pack: `scripts/tests/fixtures/pack-contract-2/acme/pack.json`.
- Contracts A and C: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-a-release-artifacts.md`.
