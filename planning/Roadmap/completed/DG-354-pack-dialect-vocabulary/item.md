---
type: "Roadmap Item"
title: "Open-source split 2e: file-format vocabulary through the pack"
description: "The file format names no organization: the entity hints key of data-model diagrams, the base theme alias and the marketecture style value get neutral canonical names, and a pack declares the spellings its stored documents use so they keep reading, validating and rendering exactly as before."
tags: ["roadmap", "DG-354"]
timestamp: "2026-11-14T04:22:26Z"
status: "done"
mcp: "n/a: no new hosted capability; validation issue wording reaches MCP unchanged with the organization pack"
---

# Open-source split 2e: file-format vocabulary through the pack

## Goal

The file format names no organization: the entity hints key of data-model diagrams, the base theme alias and the marketecture style value get neutral canonical names, and a pack declares the spellings its stored documents use so they keep reading, validating and rendering exactly as before.

## Why it matters

The phase 1 audit (DG-345) found three real file-format dependencies on the organization name: the org: hints mapping on data-model entities (issue code bad-org, schema fragment erdOrg), the base theme alias theme: org, and the style value org-marketecture. Documents stored in production use them, so the core needs a generic alias mechanism fed by pack data instead of a rename.

## Milestones

- [x] Core dialect uses neutral canonical names; a generic alias table (key, theme name, enum value) is read from the pack manifest and applied at normalization without rewriting source text
- [x] With the organization pack every existing fixture and stored spelling parses to the same normalized result and the same rendering as before; writers and importers keep emitting the pack's spelling
- [x] Generated schema/ files and editor help outside pack/ are neutral; with a pack active the editor and validator also accept the pack's spellings
- [x] The hosted API contract names no organization: scheme and style enumerations in schema/managed-api.v1.json and the schema identifiers on an organization host become generic, the server checks values against the active pack, and the contract version is bumped
- [x] Database: a new migration (093) adds a neutral column beside each of the three organization-named receipt columns, fills it and keeps the pair equal by a trigger, and relaxes the reserved theme name check to the neutral name; the server reads and writes only the neutral columns and enforces the pack's reserved names. The five earlier migration files that carry the name stay byte-identical because the runner compares checksums; dropping the old columns is DG-355
- [x] Acceptance check: dialect corpus and rendering baselines unchanged with the organization pack; neutral pack rejects the organization spellings with an ordinary unknown-key issue

## Linked research

- [RS-30](/Research/RS-30-open-source-split/topic.md)

## Decisions

- 2026-11-14 (taken for the owner, who delegated decisions for this run): migration files 014, 015, 023, 061 and 081 are not rewritten. The migration runner refuses a changed file (checksum drift), and the organization production must not change. They are history inside the code tree: the forbidden-word guard (DG-352) exempts exactly these five files, each pinned by its hash so no new mention can enter, and the neutral export keeps them. Considered and rejected: rewriting them with a list of accepted earlier checksums, which would weaken the tamper check on the production database for a cosmetic gain.
- 2026-11-14 (taken for the owner): the receipt columns are added and mirrored, not renamed. A release migrates the database before traffic moves, and a failed check switches back to the previous revision, which reads the old names; a rename would break that fallback. Migration 093 therefore names the old columns and joins the hash-pinned exemptions of the forbidden-word guard (DG-352); DG-355 drops the old columns and the trigger later. Considered and rejected: renaming in place.
- 2026-11-14 (taken for the owner): the style profile ids in the hosted contract are pack vocabularies (`style.profiles`, `style.visualChoices`), like the scheme names, so with the organization pack the resolved contract lists exactly the values it listed before.
