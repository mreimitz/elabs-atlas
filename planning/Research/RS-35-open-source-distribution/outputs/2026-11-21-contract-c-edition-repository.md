---
type: "Research Output"
title: "Contract draft C: edition repository"
description: "Proposal, not a current contract: the layout of an edition repository, its declaration file, its Dockerfile, one deploy folder per target, the build, test and release steps as plain commands that run with or without GitHub Actions, and the image tag scheme."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Contract draft C: edition repository

Status: proposal for owner review. Fixture: `scripts/tests/fixtures/edition-repository/` (a template for the fictional "acme" edition; its pack is the reference pack of contract B).

An **edition** is Atlas for one organization: the released core plus one organization pack plus that organization's deployment settings. Today an edition is a fork of the source (`fork.json`, merged from upstream). Under this contract it is a small repository that holds no Atlas source.

## The contract

### C1. Layout

```text
atlas.edition.json        the declaration (C2)
Dockerfile                builds the edition image from atlas-builder (C3)
.dockerignore             keeps checks and split folders out of the build
pack/<id>/                the organization pack, contract 2 (pack.json, brand, theme, catalog, ...)
pack/<id>/checks/         the pack's own checks, on the pack test kit
deploy/<target>/          one folder per place the edition runs (C4)
RELEASES.md               the edition's release notes
```

Nothing else is required. No `package.json`, no lockfile, no copy of the core.

### C2. `atlas.edition.json`

Schema: `scripts/tests/fixtures/edition-repository/atlas.edition.schema.json`. Example beside it.

| Key              | Required | Meaning                                                                                         |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------- |
| `edition`        | yes      | The edition's ID; equals the pack ID.                                                           |
| `version`        | yes      | The edition's own semantic version (pack content changes).                                      |
| `atlas.version`  | yes      | The exact Atlas release the edition builds from, for example `1.4.2`.                           |
| `atlas.builder`  | yes      | The builder image by digest. The tag is for people; the digest is what builds.                  |
| `atlas.runtime`  | yes      | The runtime base image by digest, as printed by `atlas version` in that builder.                |
| `pack`           | yes      | Path of the pack folder, `pack/<id>`.                                                           |
| `image`          | yes      | The edition image's name without tag.                                                           |
| `targets`        | no       | The deploy folders that exist, for example `["compose", "azure"]`.                              |

Rules: `atlas.version` must lie inside the pack's declared `atlas` range (contract B1); `atlas pack check --edition` checks this, checks that the digests match the release manifest of that Atlas version (contract A6), and refuses `local`, `guard` and `deploy` keys in the pack.

### C3. Dockerfile

The template (`scripts/tests/fixtures/edition-repository/Dockerfile`) has three steps: start from the builder by digest, copy the pack and run `atlas pack check` and `atlas build`, then copy the staged runtime onto the runtime base. It sets the labels of contract A4 plus:

| Label                             | Value                               |
| --------------------------------- | ----------------------------------- |
| `org.atlas.edition`               | The edition ID.                     |
| `org.atlas.edition.version`       | The edition version.                |
| `org.atlas.edition.atlas-range`   | The pack's declared range.          |

An edition does not build its own operations or render image; it deploys the core's `atlas-ops` and `atlas-render` of the same Atlas version. Spike S1 built exactly this shape (with `pnpm build:managed` in place of the not yet existing `atlas build`) and found the runtime identical to the in-tree build.

### C4. `deploy/<target>/`

| File                    | Content                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| `settings.json`         | Names and addresses for this target (for Azure: what `deploy.settings` holds today). No secrets.  |
| `env.example`           | Every environment key the target needs, with a comment; secrets are named, never valued.          |
| `checks/`               | Optional checks of the settings (today's `deploy.expectations`).                                  |
| target files            | For `compose`: `compose.yaml`. For `azure`: the registry task and rollout parameters.             |

The deploy kit (a later roadmap item) reads `settings.json` and performs the rollout: resolve the image tag to a digest, run `atlas-ops migrate`, switch the app, check `/api/version` and readiness. The `compose` target is the reference: it must bring up the edition, `atlas-ops`, `atlas-render` and PostgreSQL on one machine with no cloud account.

### C5. Build, test, release

Plain steps; each is one command and none needs GitHub.

| Step | Command                                                                                      | Result                                         |
| ---- | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1    | `docker run --rm -v "$PWD:/edition" <builder> atlas pack check --edition /edition`           | The pack and the declaration are valid.        |
| 2    | `docker build -t <image>:<tag> .`                                                            | The edition image.                             |
| 3    | `docker compose -f deploy/compose/compose.yaml up --wait` then the smoke request             | The image starts, migrates and answers ready.  |
| 4    | `docker push <image>:<tag>`                                                                  | The image is in the edition's registry.        |
| 5    | Deploy kit, `deploy/<target>`                                                                | Rolled out by digest.                          |

| Path                    | How the five steps run                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| Without GitHub Actions  | By hand or a shell script on any machine with Docker; or steps 2 and 4 as a registry build task (today's Azure registry task pattern), which needs only the repository and the Dockerfile. |
| With GitHub Actions     | One workflow file in the edition template that runs the same five commands; registry sign-in from the workflow's secrets. |

### C6. Image tags

`<image>:<edition version>-atlas<atlas version>`, for example `acme-atlas:2.3.0-atlas1.4.2`. Never moved. Optional moving tags `stable` and `edge` follow the same meaning as in contract A. Deployments pin the digest.

### C7. Converting an existing fork

The steps for a fork such as the first-edition one, stated here so the roadmap item can take them as criteria; none was performed:

1. Bring the pack to contract 2: add `atlas`, move `deploy.*` out, keep the checks on the test kit.
2. Create the edition repository from the template; copy `pack/<id>/` in; write `atlas.edition.json`.
3. Move the deployment settings and their checks to `deploy/azure/`.
4. Build and compare the runtime with the last fork build of the same Atlas commit (the S1 comparison).
5. Deploy the edition image to the existing environment; keep the fork read-only for one release, then archive it.

## Options compared

**Where the edition's deployment settings live.**

| Option                                           | For                                                              | Against                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| 1. In the edition repository, `deploy/<target>/` (chosen) | One repository per edition; settings are versioned with the pack. | Settings and pack share one history and one access list.   |
| 2. A separate operations repository              | Different people can own content and operations.                 | Two repositories to keep in step for a single small team.  |
| 3. Stay in the pack (today)                      | No change.                                                       | A public pack would publish deployment names; a pack could not be reused across deployments. |

**How the edition pins the core.**

| Option                                 | For                                                   | Against                                               |
| -------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------- |
| 1. Exact version plus digest (chosen)  | Reproducible; an upgrade is one reviewed change.      | Every Atlas release needs a change in each edition.   |
| 2. A moving tag such as `1`            | Editions pick up fixes on rebuild.                    | Two builds of one edition commit can differ.          |

## Acceptance criteria

1. The template repository builds the `acme` edition with steps 1 to 3 on a machine with Docker and no GitHub token, no cloud account and no source checkout.
2. `atlas.edition.json` validates against the schema; a version outside the pack's range, a wrong digest, or a pack with `deploy`, `local` or `guard` fails step 1 with the key or value named.
3. The edition image carries the labels of contract A4 and C3.
4. The edition runtime equals the in-tree build of the same pack and Atlas commit, file for file.
5. `deploy/compose` brings up the edition with PostgreSQL, operations and render images and answers ready; `env.example` lists every key the server refuses to start without.
6. The same five commands run inside the template's workflow file when Actions are enabled, with no step that exists only there.
7. The converted first edition serves the same pages as the fork build it replaces (browser proof on the edition image).

## Open questions

1. Does the edition template live in the Atlas repository (a folder that is copied) or as its own template repository?
2. Edition images: one registry per organization, or may editions publish to the Atlas namespace?
3. Should the edition repository hold the organization's catalog and starter content too, or only the pack? Today both are inside the pack.
4. Who runs the first-edition conversion, and in which release window? It writes to another repository, which this phase did not touch.
5. Is the `compose` target also the supported way to run Atlas on one server in production, or only the reference for testing?

# Citations

- Today's fork model: `schema/fork-declaration.v1.json`, `scripts/fork-merge-upstream.mjs`, `docs/organization-pack.md`.
- Build stages the template reuses: `Dockerfile`, `.dockerignore`, `scripts/build-managed.mjs`.
- Today's registry task: `infra/azure/release-task.yaml`, `scripts/deploy/rollout.sh`.
- Spike S1: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s1-builder-parity.md`.
- Contracts A and B: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-a-release-artifacts.md`, `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-b-pack-contract-2.md`.
