---
type: "Research Output"
title: "Spike S1: builder parity"
description: "Result of building the first edition from a builder image in a separate build context that holds only the pack, compared with the in-tree build of the same commit: the two runtime file trees are identical (4,398 files, no difference); the builder saves about 15 seconds of a 3-minute build."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Spike S1: builder parity

Status: ran on 2026-11-21 on the owner's Mac (Docker Desktop). Nothing was merged, pushed or deployed. The first-edition pack was a read-only copy; nothing was written to its repository.

## Question

Can an edition be built from a published builder image and a build context that holds only the organization pack, and is the result the same as today's in-tree build?

## What ran

| Item              | Value                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base commit       | `753e514e648d290fa6faad5c364a3f2ac283885f`, the `upstream` value in the first-edition pack's `fork.json`; an ancestor of `main`. Throwaway worktree `.claude/worktrees/rs35-s1-builder`. |
| Pack              | Copy of `pack/first-edition` from the first-edition fork checkout, taken read-only.                                                                                                   |
| Builder image     | `rs35-s1-builder:753e514`: the release `Dockerfile`'s build stage up to the line before `COPY pack/`, with `COPY pack/neutral/` in its place. No build ran in it.   |
| Edition build     | A separate folder holding only `Dockerfile`, `.dockerignore` and `pack/first-edition/`: `FROM` the builder, `COPY pack/first-edition/`, `pnpm build:managed`, stage the runtime, copy it onto the pinned Node 22 base. |
| In-tree build     | The unchanged release `Dockerfile` in the worktree with `--build-arg ATLAS_PACK=first-edition`.                                                                              |
| Comparison        | `/app` of both runtime images exported with `docker cp`; SHA-256 of every file; `diff` of the two sorted lists.                                                     |
| Scratch           | `.evidence/rs35-s1/` (git-ignored): both Dockerfiles, `run.sh`, the three build logs, `times.txt`, both checksum lists.                                             |

All three builds ran with `--no-cache`.

## What was observed

1. **File-level differences: none.** Both runtime trees hold 4,398 files and the checksum lists are identical, the build marker `dist/.atlas-managed-build.json` and the content engine included. Both images report the same size (324,460,373 bytes) and seven layers. The image IDs differ, as expected for two separate builds (layer timestamps).
2. **Build times.**

   | Build                         | Wall time | Longest step                          |
   | ----------------------------- | --------- | ------------------------------------- |
   | Builder image                 | 29 s      | `pnpm install` 12.8 s                 |
   | Edition from the builder      | 181 s     | `pnpm build:managed` 168 s            |
   | In-tree, whole Dockerfile     | 196 s     | `pnpm build:managed` 172 s (it also builds the operations stage) |

   The builder image is 929,572,725 bytes.

3. **The builder saves little time as designed here.** It removes the dependency install and the source copy (about 15 s). The frontend and server build, which is nearly all of the time, still runs once per edition because the pack is compiled in.
4. **The edition build context needed its own `.dockerignore`.** Without the pack exclusions of the core's `.dockerignore` (`pack/*/checks`, `pack/*/split`), the pack's checks and split folder would enter the build. Contract C therefore ships the ignore file with the edition template.
5. **The builder image must carry `pack/neutral/`.** Packs layer over the neutral base, and the build reads both.

## What stays unverified

- Only the runtime image was compared. The operations image (`atlas-ops`) and the render service image were not built from a builder.
- One base commit and one pack. The current `main` (29 commits later) was not tried.
- Bit-for-bit reproducibility across machines and across time (base image digests, registry state) was not tested; both builds ran minutes apart on one machine. A `pnpm install` for another worktree ran at the same time and may have slowed the first builds slightly.
- The builder was not pushed to or pulled from a registry, and no `atlas` command exists yet inside it; the edition Dockerfile called `pnpm build:managed` directly.
- Whether the builder image leaks anything it should not (it holds the full source tree and all development dependencies) was not reviewed. It is a build tool, not a runtime image, but it will be public.

## What it means for the contracts

- Contract A can require file-level parity between an edition built from the builder and the same pack built in-tree, and name this comparison as the acceptance test.
- Contract A should state that the builder's value is "no source checkout and no fork", not build speed. A faster path (building the pack-independent parts once) is a separate, later question and belongs with the run-time pack of owner decision 1.

# Citations

- Release build: `Dockerfile`, `.dockerignore`, `scripts/build-managed.mjs`.
- Pack selection and layering: `docs/organization-pack.md`, `server/organization-pack.mjs`.
- Fork declaration with the `upstream` commit: `schema/fork-declaration.v1.json`.
- The concept document: `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-open-source-concept.md`.
