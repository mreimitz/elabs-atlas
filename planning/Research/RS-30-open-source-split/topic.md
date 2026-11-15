---
type: "Research Topic"
title: "Open-source split: neutral core and organization pack"
description: "How can Atlas become a neutral open-source repository (elabs-atlas) that is the main place of development, while the source repository continues as a fork that carries only the organization's theme and seed content and can pull every new upstream version without conflicts?"
tags: ["research", "RS-30"]
timestamp: "2026-11-14T00:32:08Z"
status: "active"
---

# Open-source split: neutral core and organization pack

## Objective

How can Atlas become a neutral open-source repository (elabs-atlas) that is the main place of development, while the source repository continues as a fork that carries only the organization's theme and seed content and can pull every new upstream version without conflicts?

## Why now / what it feeds

The owner decided on 2026-11-13 that Atlas is to be an open platform for many companies. The decision feeds a set of roadmap items for the pack seam, the neutral seed, the repository cut and the re-rooting of the organization fork.

## Scope

**In:** Repository structure and git history; the organization pack contract (theme, fonts, icons, catalog seed, starter content, document decorations, product wording, deploy parameters); the neutral default seed; guard checks in both repositories; migration order that keeps the organization production releasing; licence (Apache 2.0) and third-party artwork notes.

**Out:** Sign-in systems other than Microsoft (later item); replacing the fork with a pack-only repository that consumes a released Atlas image (later step); a newly designed icon family; any change to the organization production behaviour; writing to the new repository from this one.

## Deliverable

A decision-oriented research output for the owner: findings, the chosen approach with the alternatives considered, the pack contract, phases with acceptance criteria, and the proposed roadmap items.

## Success criteria

The owner approves the output; every the organization-specific area found in the repository is assigned to neutralize, move to pack or stay as the organization history; each phase has a measurable acceptance check; roadmap items can be created from it without further owner questions.

## Finding from the phase 1 audit (2026-11-14)

The file format has three real dependencies on the organization name, not only sample text: the `org:` hints mapping on data-model entities (issue code `bad-org`, schema fragment `erdOrg`), the base theme alias `theme: org` with the scheme names `org-light` and `org-dark`, and the style value `org-marketecture`. Stored documents use them. They do not change what existing documents mean: the core gets neutral canonical names and a generic alias table that a pack fills with its stored spellings. This adds one part to phase 2, roadmap item DG-354 (file-format vocabulary through the pack); the per-mention audit is delivered by DG-345.
