---
type: "Research Topic"
title: "Open-source distribution: releases, editions, identity and deployment"
description: "How does Atlas ship versioned, signed release artifacts that a company can pin to, so that an organization keeps only an edition repository (its pack, a pinned Atlas version and deploy configuration) with no upstream source, signs in through systems other than Microsoft, and runs on more than one hosting target?"
tags: ["research", "RS-35"]
timestamp: "2026-11-21T16:23:59Z"
status: "active"
---

# Open-source distribution: releases, editions, identity and deployment

## Objective

How does Atlas ship versioned, signed release artifacts that a company can pin to, so that an organization keeps only an edition repository (its pack, a pinned Atlas version and deploy configuration) with no upstream source, signs in through systems other than Microsoft, and runs on more than one hosting target?

## Why now / what it feeds

RS-30 (open-source split) delivered the neutral core and pack contract 1 but left out two things: its option C (the pack-only repository) and sign-in systems other than Microsoft. The owner's concept document of 2026-11-21 covers both plus release engineering and deployment targets. This topic is phase 0 of that concept: it feeds roadmap items for release engineering, the edition model, the identity port, the deploy kit and the community files.

## Scope

**In:** Release artifacts (images atlas, atlas-ops, atlas-render, atlas-builder; versions, channels, signing, upgrade guarantee); pack contract 2 and the pack test kit; the edition repository contract; the identity port with the Entra adapter and Better Auth adapters (Personal, Team, Enterprise SSO, SCIM), the generalized subject key and the setup wizard; mail, scheduler and storage ports; deployment tiers (Compose, Azure Container Apps, Vercel, Helm); four spikes (builder parity, Better Auth bridge, subject key migration, a Vercel test plan). Contract drafts and spike results only.

**Out:** Licensing, trademarks and contribution terms (the owner handles them); any product code; any change to the first-edition-atlas repository; re-enabling GitHub Actions; Azure, registry or production commands; deploying to Vercel; the run-time pack (later step); docs/ and schema/ changes, because a proposal is not a current contract.

## Deliverable

For the owner: the filed concept document, five contract drafts (release artifacts, pack contract 2, edition repository, identity port, mail/scheduler/storage ports) with fixtures under scripts/tests/fixtures/, one result file per spike, and after approval the roadmap items in delivery order.

## Success criteria

The owner approves the contracts; each contract carries acceptance criteria an implementer can test, compares options where a real trade-off exists and lists its open questions; each spike has a written result stating what ran, what was observed and what stays unverified; roadmap items can be created from the contracts without further owner questions.

## Predecessor

This topic continues [RS-30](../RS-30-open-source-split/topic.md) (open-source split: neutral core and organization pack). RS-30 put two things out of scope, and this topic takes them up: the pack-only repository that consumes a released Atlas image (RS-30's option C), and sign-in systems other than Microsoft. It adds release engineering and deployment targets. The concept document is filed as [the concept output](outputs/2026-11-21-open-source-concept.md).

## Owner decisions (2026-11-21)

Asked once at the start of phase 0 and answered by the owner in the session of 2026-11-21.

| #   | Decision                                                                                                                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Editions build from a builder image now. A pack read at run time comes later.                                                                                                                                                                                                                         |
| 2   | Better Auth is the sign-in engine behind the identity port. The existing Entra code is kept as an adapter.                                                                                                                                                                                            |
| 3   | Atlas keeps its own sessions and exchanges into them after sign-in.                                                                                                                                                                                                                                   |
| 4   | One organization per deployment.                                                                                                                                                                                                                                                                      |
| 5   | The elabs-components repository is opened to outside fixes.                                                                                                                                                                                                                                           |
| 6   | Vercel is tier 2 while its container runtime is in beta.                                                                                                                                                                                                                                              |
| 7   | Version 1.0.0 at public launch. Date names become build metadata.                                                                                                                                                                                                                                     |
| 8   | The planning bundle stays in the public tree. Run logs and hand-off notes move out.                                                                                                                                                                                                                   |
| 9   | The repository goes public "after we completed all the current running work" (owner's words; no date). The GitHub Actions workflows come back on once it is public. Until then they stay disabled (owner decision 2026-11-06), so every contract describes a release path that works without Actions. |

Decision 9 leaves one point open: which work counts as "the current running work". It is listed under open questions in the contracts.

## Owner answers at the approval stop (2026-11-21)

Asked after the contracts and spikes were written, before any roadmap item was allocated.

| Question                                   | Answer                                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Create the roadmap items?                  | Yes, all of them. Allocated as DG-389 to DG-405, in delivery order.                            |
| How is a person keyed for other providers? | Keep today's key and add to it (contract draft D, option A; spike S3).                         |
| When does the repository go public?        | The owner decides later. This replaces the wording of decision 9; nothing is published before. |
| Run the Vercel test for real?              | Yes; the owner will name the account or project (DG-404 waits for that).                       |

## Owner answers in the question round (2026-11-21)

Asked after the roadmap items were allocated, to close the open questions of the contract drafts. Where an answer differs from a draft, the answer wins; the items carry it.

| Subject                         | Answer                                                                                                                                              | Item           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Edition template                | A folder in the Atlas repository that organizations copy.                                                                                           | DG-393         |
| Edition images                  | Each organization's own registry.                                                                                                                   | DG-393         |
| Compose in production           | Supported.                                                                                                                                          | DG-402         |
| Edition content                 | Catalog and starter content stay in the pack.                                                                                                       | DG-393         |
| Core images                     | GitHub's container registry.                                                                                                                        | DG-391         |
| Version bump                    | The tool proposes, the owner confirms.                                                                                                              | DG-391         |
| Render service                  | Released with every Atlas version, same number.                                                                                                     | DG-389         |
| ARM                             | Required at launch.                                                                                                                                 | DG-391         |
| Development builds              | Published only from launch.                                                                                                                         | DG-391         |
| Compatibility                   | Atlas runs nowhere in production except the first-edition copy; only the local test database and that copy need migrating (owner's words, shortened).       | all            |
| Old pack format                 | Removed outright when the new one ships.                                                                                                            | DG-392         |
| Rollback promise                | From version 1.0.0.                                                                                                                                 | DG-391         |
| Linked sign-in                  | Not in the first version.                                                                                                                           | DG-397         |
| Admission without a directory   | Invitation only.                                                                                                                                    | DG-398         |
| Image storage                   | Database only in the first version.                                                                                                                 | DG-403         |
| System email                    | A configured system address.                                                                                                                        | DG-403         |
| first-edition conversion                 | A session in the first-edition repository, after the template and deploy kit exist.                                                                          | DG-394         |
| Administrators and people search | Atlas keeps its own list.                                                                                                                          | DG-397         |
| Ready-made schedules            | Compose, Azure and Vercel.                                                                                                                          | DG-402, DG-404 |
| Vercel account                  | Named by the owner when the item starts.                                                                                                            | DG-404         |

Still the owner's, by their own answer: when the repository goes public.

## Not verified (carried over from the concept document)

The concept was a read-only review. Each line names the spike or step of this topic that addresses it, if any.

- first-edition-atlas was read through GitHub only (root listing, 25 latest commits, `pack/first-edition/pack.json`, `fork.json`, deploy settings). Its workflows, first-edition-only checks and local state were not opened. Spike S1 reads the local `pack/first-edition` read-only.
- That Better Auth mounts on a plain Node HTTP server with the existing `pg` pool and exchanges cleanly into Atlas sessions. Spike S2.
- Vercel's duration, memory and image-size limits for the container runtime were not read in full; the product is in beta. Spike S4 is a test plan only.
- Event stream reconnect, and the behaviour of in-process state across several replicas, were not traced in the client code. Not addressed in phase 0.
- Whether elabs-atlas and elabs-components are public today was not checked. Not addressed in phase 0.
- Licensing, trademarks and contribution terms are out of scope; the owner handles them.
