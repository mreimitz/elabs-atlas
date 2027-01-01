---
type: "Roadmap Item"
title: "Convert the first edition from a fork to an edition repository"
description: "The first edition is built from the edition template on a released Atlas, serves the same pages as the fork build it replaces, and the fork is archived after one release."
tags: ["roadmap", "DG-394"]
timestamp: "2026-11-21T17:16:55Z"
status: "planned"
milestone: "Alongside"
depends_on: ["DG-392", "DG-393", "DG-402", "DG-529", "DG-531"]
mcp: "n/a: repository conversion, no hosted capability"
---

# Convert the first edition from a fork to an edition repository

## Goal

The first edition is built from the edition template on a released Atlas, serves the same pages as the fork build it replaces, and the fork is archived after one release.

## Why it matters

The first-edition fork is the one real edition; converting it is the proof that the edition model works and ends the upstream merges.

## Milestones

- [ ] First-edition pack on contract 2, its checks on the test kit alone
- [ ] Edition repository created from the template; deployment settings and their checks under deploy/azure
- [ ] Edition runtime compared with the last fork build of the same Atlas commit
- [ ] Edition image deployed to the existing environment; fork read-only for one release, then archived

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-c-edition-repository.md` (a proposal until this item makes it a current contract).

1. Contract C, criterion 7: the converted first edition serves the same pages as the fork build it replaces (browser proof on the edition image).
2. Contract B, criterion 7: the first-edition pack's checks run on the kit alone after its conversion.
3. The five steps of contract C7 are done in order, each with its evidence.

## Dependencies

- DG-392
- DG-393
- DG-529 (the pack test kit covers this edition's checks)
- DG-531 (a released, tested procedure for upgrading a server across many releases, which the edition's production upgrade follows)
- DG-402

## Notes

- **Work in another repository.** Every change of this item is made in the first edition's repository by whoever owns it, in a session opened there; nothing in this item is done from the Atlas checkout. This item is the record and the acceptance list.
- Open question 4 of contract C (who runs the conversion, and in which release window) is the owner's.

## Owner decisions (2026-11-21, question round)

- The conversion is done by a session opened in the first-edition repository after DG-393 and DG-402 are done; this repository provides a ready-to-paste task for it and changes nothing there.
- Because contract 1 is removed outright (DG-392), the fork is not kept in step with newer Atlas versions in the meantime.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
